import mysql, { RowDataPacket, ResultSetHeader } from 'mysql2';
import { Connect, Query } from '../db/db.js';

export interface TicketCounts {
    adult: number;
    senior: number;
    child: number;
}

export interface OrderInput {
    customerId?: number;
    userId?: number;
    email: string;
    showtimeId: number;
    seatIds: Array<string | number>;
    tickets: TicketCounts;
}

export interface PaymentInput {
    method: 'SAVED' | 'NEW';
    savedCardId?: number;
    lastFour?: string;
}

export interface ShowtimeDetails {
    showtimeId: number;
    movieId: number;
    movieTitle: string;
    mpaaRating: string;
    trailerImageUrl: string;
    showroomId: number;
    showroomName: string;
    showTime: string;
}

export interface ResolvedSeat {
    showSeatId: number;
    label: string;
    status: string;
}

export class ShowtimeService {
    async getShowtimeDetails(showtimeId: number): Promise<ShowtimeDetails> {
        const connection = await Connect();
        const sql = `
            SELECT 
                s.id AS showtimeId,
                s.movie_id AS movieId,
                m.title AS movieTitle,
                m.mpaa_rating AS mpaaRating,
                m.trailer_image_url AS trailerImageUrl,
                s.showroom_id AS showroomId,
                sr.name AS showroomName,
                s.show_time AS showTime
            FROM showtimes s
            INNER JOIN movies m ON s.movie_id = m.id
            INNER JOIN showrooms sr ON s.showroom_id = sr.id
            WHERE s.id = ${mysql.escape(showtimeId)}
            LIMIT 1
        `;

        const rows = await Query<RowDataPacket[]>(connection, sql, true);
        const row = rows?.[0];

        if (!row) {
            throw new Error(`Showtime with ID ${showtimeId} not found.`);
        }

        return {
            showtimeId: Number(row.showtimeId),
            movieId: Number(row.movieId),
            movieTitle: row.movieTitle,
            mpaaRating: row.mpaaRating,
            trailerImageUrl: row.trailerImageUrl,
            showroomId: Number(row.showroomId),
            showroomName: row.showroomName,
            showTime: row.showTime instanceof Date
                ? row.showTime.toISOString()
                : String(row.showTime)
        };
    }
}

export class SeatService {
    async resolveShowSeats(
        connection: mysql.Connection,
        showtimeId: number,
        seatIds: Array<string | number>
    ): Promise<ResolvedSeat[]> {
        const resolved: ResolvedSeat[] = [];

        for (const rawSeat of seatIds) {
            const seatStr = String(rawSeat).trim();
            let checkSql: string;

            if (/^\d+$/.test(seatStr)) {
                const numericId = Number(seatStr);
                checkSql = `
                    SELECT ss.id AS showSeatId, CONCAT(s.row_label, s.seat_number) AS label, ss.status
                    FROM show_seats ss
                    INNER JOIN seats s ON ss.seat_id = s.id
                    WHERE ss.showtime_id = ${mysql.escape(showtimeId)}
                      AND (ss.id = ${mysql.escape(numericId)} OR ss.seat_id = ${mysql.escape(numericId)})
                    LIMIT 1
                `;
            } else {
                const match = seatStr.match(/^([A-Za-z]+)(\d+)$/);
                if (!match) {
                    throw new Error(`Invalid seat identifier format: "${seatStr}"`);
                }
                const rowLabel = match[1]!.toUpperCase();
                const seatNumber = Number(match[2]);

                checkSql = `
                    SELECT ss.id AS showSeatId, CONCAT(s.row_label, s.seat_number) AS label, ss.status
                    FROM show_seats ss
                    INNER JOIN seats s ON ss.seat_id = s.id
                    WHERE ss.showtime_id = ${mysql.escape(showtimeId)}
                      AND s.row_label = ${mysql.escape(rowLabel)}
                      AND s.seat_number = ${mysql.escape(seatNumber)}
                    LIMIT 1
                `;
            }

            const rows = await Query<RowDataPacket[]>(connection, checkSql, false);
            const row = rows?.[0];

            if (!row) {
                throw new Error(`Seat "${seatStr}" does not exist for showtime #${showtimeId}.`);
            }

            resolved.push({
                showSeatId: Number(row.showSeatId),
                label: String(row.label),
                status: String(row.status)
            });
        }

        return resolved;
    }

    async verifyAndHoldSeats(showtimeId: number, seatIds: Array<string | number>): Promise<boolean> {
        if (!seatIds || seatIds.length === 0) return false;

        const connection = await Connect();
        try {
            const seats = await this.resolveShowSeats(connection, showtimeId, seatIds);

            if (seats.some((s) => s.status !== 'AVAILABLE')) {
                return false;
            }

            const holdSessionId = `HOLD-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

            for (const seat of seats) {
                const holdSql = `
                    UPDATE show_seats
                    SET status = 'HELD',
                        hold_session_id = ${mysql.escape(holdSessionId)},
                        hold_expires_at = DATE_ADD(NOW(), INTERVAL 10 MINUTE)
                    WHERE id = ${mysql.escape(seat.showSeatId)}
                      AND showtime_id = ${mysql.escape(showtimeId)}
                `;
                await Query<ResultSetHeader>(connection, holdSql, false);
            }

            return true;
        } finally {
            connection.end();
        }
    }

    async markSeatsBooked(showtimeId: number, seatIds: Array<string | number>): Promise<ResolvedSeat[]> {
        const connection = await Connect();
        try {
            const seats = await this.resolveShowSeats(connection, showtimeId, seatIds);

            for (const seat of seats) {
                if (seat.status === 'BOOKED' || seat.status === 'UNAVAILABLE') {
                    throw new Error(`Seat ${seat.label} is no longer available.`);
                }
            }

            for (const seat of seats) {
                const sql = `
                    UPDATE show_seats
                    SET status = 'BOOKED',
                        hold_session_id = NULL,
                        hold_expires_at = NULL
                    WHERE id = ${mysql.escape(seat.showSeatId)}
                      AND showtime_id = ${mysql.escape(showtimeId)}
                `;
                await Query<ResultSetHeader>(connection, sql, false);
            }

            return seats;
        } finally {
            connection.end();
        }
    }

    async releaseSeatsByShowSeatIds(showtimeId: number, showSeatIds: number[]): Promise<void> {
        if (!showSeatIds || showSeatIds.length === 0) return;

        const connection = await Connect();
        try {
            for (const showSeatId of showSeatIds) {
                const sql = `
                    UPDATE show_seats
                    SET status = 'AVAILABLE',
                        hold_session_id = NULL,
                        hold_expires_at = NULL
                    WHERE id = ${mysql.escape(showSeatId)}
                      AND showtime_id = ${mysql.escape(showtimeId)}
                `;
                await Query<ResultSetHeader>(connection, sql, false);
            }
        } finally {
            connection.end();
        }
    }
}

export class PricingService {
    async getUnitPrices(): Promise<TicketCounts> {
        const prices: TicketCounts = {
            adult: 12.0,
            senior: 10.0,
            child: 8.0
        };

        try {
            const connection = await Connect();
            try {
                await Query<ResultSetHeader>(
                    connection,
                    `INSERT IGNORE INTO ticket_prices (ticket_type, price) VALUES ('ADULT', 12.00), ('SENIOR', 10.00), ('CHILD', 8.00)`,
                    false
                );

                const rows = await Query<RowDataPacket[]>(
                    connection,
                    `SELECT ticket_type, price FROM ticket_prices`,
                    false
                );

                if (Array.isArray(rows) && rows.length > 0) {
                    rows.forEach((r) => {
                        const key = String(r.ticket_type).toLowerCase() as keyof TicketCounts;
                        if (key in prices) {
                            prices[key] = Number(r.price);
                        }
                    });
                }
            } finally {
                connection.end();
            }
        } catch {
            // Fall back to defaults
        }

        return prices;
    }

    async calculateSubtotal(tickets: TicketCounts): Promise<number> {
        const prices = await this.getUnitPrices();
        return (
            tickets.adult * prices.adult +
            tickets.senior * prices.senior +
            tickets.child * prices.child
        );
    }
}

export class BookingService {
    async getCustomerBookings(customerId: number) {
        const connection = await Connect();
        try {
            const sql = `
                SELECT 
                    b.id,
                    b.booking_number,
                    m.title AS movie_title,
                    sr.name AS showroom_name,
                    s.show_time,
                    b.total_amount,
                    b.booking_date,
                    b.status,
                    GROUP_CONCAT(CONCAT(st.row_label, st.seat_number) ORDER BY st.row_label, st.seat_number SEPARATOR ',') AS seats,
                    SUM(CASE WHEN t.ticket_type = 'ADULT' THEN 1 ELSE 0 END) AS adult_count,
                    SUM(CASE WHEN t.ticket_type = 'SENIOR' THEN 1 ELSE 0 END) AS senior_count,
                    SUM(CASE WHEN t.ticket_type = 'CHILD' THEN 1 ELSE 0 END) AS child_count
                FROM bookings b
                INNER JOIN showtimes s ON b.showtime_id = s.id
                INNER JOIN movies m ON s.movie_id = m.id
                INNER JOIN showrooms sr ON s.showroom_id = sr.id
                LEFT JOIN tickets t ON t.booking_id = b.id
                LEFT JOIN show_seats ss ON t.show_seat_id = ss.id
                LEFT JOIN seats st ON ss.seat_id = st.id
                WHERE b.customer_id = ${mysql.escape(customerId)}
                GROUP BY b.id
                ORDER BY b.booking_date DESC
            `;

            const rows = await Query<RowDataPacket[]>(connection, sql, true);

            return (rows || []).map((r) => ({
                id: Number(r.id),
                booking_number: r.booking_number,
                movie_title: r.movie_title,
                showroom_name: r.showroom_name,
                show_time: r.show_time instanceof Date ? r.show_time.toISOString() : String(r.show_time),
                selected_seats: r.seats ? String(r.seats).split(',') : [],
                tickets: {
                    adult: Number(r.adult_count || 0),
                    senior: Number(r.senior_count || 0),
                    child: Number(r.child_count || 0)
                },
                total_amount: Number(r.total_amount),
                booking_date: r.booking_date instanceof Date ? r.booking_date.toISOString() : String(r.booking_date),
                status: r.status
            }));
        } catch (err) {
            connection.end();
            throw err;
        }
    }

    async createBookingRecord(data: {
        customerId?: number;
        userId?: number;
        email: string;
        showtimeId: number;
        subtotal: number;
        totalAmount: number;
        paymentCardId?: number;
    }) {
        const bookingNumber = `BK-${Math.floor(100000 + Math.random() * 900000)}`;
        const connection = await Connect();

        try {
            const lookupSql = (data.customerId ?? data.userId)
                ? `SELECT * FROM users WHERE id = ${mysql.escape(data.customerId ?? data.userId)} LIMIT 1`
                : `SELECT * FROM users WHERE email = ${mysql.escape(data.email)} LIMIT 1`;

            const userRows = await Query<RowDataPacket[]>(connection, lookupSql, false);
            const userRow = userRows?.[0];

            if (!userRow) {
                throw new Error(`No registered user found for ${data.email}. Please log in first.`);
            }

            const resolvedUserId = Number(userRow.id);

            const adminRows = await Query<RowDataPacket[]>(
                connection,
                `SELECT user_id FROM admins WHERE user_id = ${mysql.escape(resolvedUserId)} LIMIT 1`,
                false
            );
            if (adminRows && adminRows.length > 0) {
                throw new Error('Admin accounts cannot book tickets. Please log in with a customer account.');
            }

            const customerRows = await Query<RowDataPacket[]>(
                connection,
                `SELECT user_id FROM customers WHERE user_id = ${mysql.escape(resolvedUserId)} LIMIT 1`,
                false
            );

            if (!customerRows || customerRows.length === 0) {
                await Query<ResultSetHeader>(
                    connection,
                    `INSERT INTO customers (user_id, first_name, last_name, phone_number, status, is_verified)
                     VALUES (${mysql.escape(resolvedUserId)}, 'Customer', 'User', '000-000-0000', 'ACTIVE', TRUE)`,
                    false
                );
            }

            const sql = `
                INSERT INTO bookings (
                    booking_number,
                    customer_id,
                    showtime_id,
                    payment_card_id,
                    confirmation_email,
                    status,
                    subtotal,
                    total_amount
                )
                VALUES (
                    ${mysql.escape(bookingNumber)},
                    ${mysql.escape(resolvedUserId)},
                    ${mysql.escape(data.showtimeId)},
                    ${mysql.escape(data.paymentCardId || null)},
                    ${mysql.escape(data.email)},
                    'CONFIRMED',
                    ${mysql.escape(data.subtotal)},
                    ${mysql.escape(data.totalAmount)}
                )
            `;

            const result = await Query<ResultSetHeader>(connection, sql, false);

            return {
                bookingId: result.insertId,
                bookingNumber,
                status: 'CONFIRMED',
                customerId: resolvedUserId,
                email: data.email,
                showtimeId: data.showtimeId,
                totalAmount: data.totalAmount
            };
        } finally {
            connection.end();
        }
    }

    async getBookingById(bookingId: number) {
        const connection = await Connect();
        try {
            const bookingSql = `
                SELECT id AS bookingId, showtime_id AS showtimeId, confirmation_email AS email, status
                FROM bookings
                WHERE id = ${mysql.escape(bookingId)}
                LIMIT 1
            `;
            const rows = await Query<RowDataPacket[]>(connection, bookingSql, false);
            const bookingRow = rows?.[0];

            if (!bookingRow) {
                return null;
            }

            const ticketSql = `
                SELECT show_seat_id
                FROM tickets
                WHERE booking_id = ${mysql.escape(bookingId)}
            `;
            const ticketRows = await Query<RowDataPacket[]>(connection, ticketSql, false);

            return {
                bookingId: Number(bookingRow.bookingId),
                showtimeId: Number(bookingRow.showtimeId),
                email: bookingRow.email,
                status: bookingRow.status,
                showSeatIds: ticketRows.map((t) => Number(t.show_seat_id))
            };
        } finally {
            connection.end();
        }
    }

    async markBookingCancelled(bookingId: number): Promise<void> {
        const connection = await Connect();
        const sql = `
            UPDATE bookings
            SET status = 'CANCELLED'
            WHERE id = ${mysql.escape(bookingId)}
        `;
        await Query<ResultSetHeader>(connection, sql, true);
    }
}

export class TicketService {
    async generateTickets(
        bookingId: number,
        showtimeId: number,
        resolvedSeats: ResolvedSeat[],
        tickets: TicketCounts,
        unitPrices: TicketCounts
    ) {
        const tiers: Array<{ type: 'ADULT' | 'SENIOR' | 'CHILD'; price: number }> = [
            ...Array(tickets.adult).fill({ type: 'ADULT', price: unitPrices.adult }),
            ...Array(tickets.senior).fill({ type: 'SENIOR', price: unitPrices.senior }),
            ...Array(tickets.child).fill({ type: 'CHILD', price: unitPrices.child })
        ];

        const generated = [];
        const connection = await Connect();

        try {
            for (let i = 0; i < resolvedSeats.length; i++) {
                const seat = resolvedSeats[i]!;
                const tier = tiers[i] || { type: 'ADULT', price: unitPrices.adult };

                const sql = `
                    INSERT INTO tickets (booking_id, showtime_id, show_seat_id, ticket_type, price)
                    VALUES (
                        ${mysql.escape(bookingId)},
                        ${mysql.escape(showtimeId)},
                        ${mysql.escape(seat.showSeatId)},
                        ${mysql.escape(tier.type)},
                        ${mysql.escape(tier.price)}
                    )
                `;
                const res = await Query<ResultSetHeader>(connection, sql, false);

                generated.push({
                    ticketId: res.insertId,
                    ticketCode: `TKT-${res.insertId}`,
                    seat: seat.label,
                    showSeatId: seat.showSeatId,
                    ticketType: tier.type,
                    price: tier.price,
                    showtimeId
                });
            }
        } finally {
            connection.end();
        }

        return generated;
    }

    async voidTickets(bookingId: number): Promise<void> {
        const connection = await Connect();
        const sql = `
            DELETE FROM tickets
            WHERE booking_id = ${mysql.escape(bookingId)}
        `;
        await Query<ResultSetHeader>(connection, sql, true);
    }
}

export class EmailService {
    async sendConfirmationEmail(
        to: string,
        bookingNumber: string,
        movieTitle: string,
        seats: string[],
        total: number
    ) {
        console.log(
            `[EmailService] Confirmation ${bookingNumber} sent to ${to}: ${movieTitle} | Seats: ${seats.join(', ')} | Total: $${total.toFixed(2)}`
        );
    }

    async sendCancellationEmail(to: string, bookingId: number) {
        console.log(`[EmailService] Cancellation notice for booking #${bookingId} sent to ${to}`);
    }
}

export class BookingFacade {
    private showtimeService = new ShowtimeService();
    private seatService = new SeatService();
    private pricingService = new PricingService();
    private bookingService = new BookingService();
    private ticketService = new TicketService();
    private emailService = new EmailService();

    async holdSeats(showtimeId: number, seatIds: Array<string | number>) {
        const showtime = await this.showtimeService.getShowtimeDetails(showtimeId);
        if (!showtime) {
            throw new Error('Showtime not found.');
        }

        const held = await this.seatService.verifyAndHoldSeats(showtimeId, seatIds);
        if (!held) {
            throw new Error('One or more selected seats are no longer available.');
        }

        return {
            success: true,
            showtimeId,
            heldSeats: seatIds
        };
    }

    async getSummary(order: OrderInput) {
        const totalTickets = order.tickets.adult + order.tickets.senior + order.tickets.child;
        if (totalTickets < 1 || order.seatIds.length !== totalTickets) {
            throw new Error('Ticket count must match the number of selected seats.');
        }

        const [showtime, subtotal] = await Promise.all([
            this.showtimeService.getShowtimeDetails(order.showtimeId),
            this.pricingService.calculateSubtotal(order.tickets)
        ]);

        return {
            showtimeId: order.showtimeId,
            movieTitle: showtime.movieTitle,
            showroom: showtime.showroomName,
            showTime: showtime.showTime,
            selectedSeats: order.seatIds,
            tickets: order.tickets,
            subtotal
        };
    }

    async checkout(order: OrderInput, payment: PaymentInput) {
        const summary = await this.getSummary(order);
        const unitPrices = await this.pricingService.getUnitPrices();

        const booking = await this.bookingService.createBookingRecord({
            customerId: order.customerId,
            userId: order.userId,
            email: order.email,
            showtimeId: order.showtimeId,
            subtotal: summary.subtotal,
            totalAmount: summary.subtotal,
            paymentCardId: payment.savedCardId
        });

        const resolvedSeats = await this.seatService.markSeatsBooked(order.showtimeId, order.seatIds);

        const generatedTickets = await this.ticketService.generateTickets(
            booking.bookingId,
            order.showtimeId,
            resolvedSeats,
            order.tickets,
            unitPrices
        );

        await this.emailService.sendConfirmationEmail(
            order.email,
            booking.bookingNumber,
            summary.movieTitle,
            resolvedSeats.map((s) => s.label),
            summary.subtotal
        );

        return {
            bookingNumber: booking.bookingNumber,
            status: booking.status,
            summary,
            tickets: generatedTickets,
            paymentMethod: payment.method
        };
    }

    async getCustomerBookings(customerId: number) {
        return this.bookingService.getCustomerBookings(customerId);
    }

    async cancel(bookingId: number) {
        const booking = await this.bookingService.getBookingById(bookingId);
        if (!booking) {
            throw new Error('Booking not found.');
        }

        await this.ticketService.voidTickets(bookingId);
        await this.seatService.releaseSeatsByShowSeatIds(booking.showtimeId, booking.showSeatIds);
        await this.bookingService.markBookingCancelled(bookingId);
        await this.emailService.sendCancellationEmail(booking.email, bookingId);

        return {
            success: true,
            bookingId,
            status: 'CANCELLED'
        };
    }
}