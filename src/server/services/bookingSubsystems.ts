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
    seatIds: string[];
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
    async verifyAndHoldSeats(showtimeId: number, seatIds: string[]): Promise<boolean> {
        if (!seatIds || seatIds.length === 0) return false;

        const parsedSeats = seatIds.map((label) => ({
            rowLabel: label.charAt(0).toUpperCase(),
            seatNumber: Number(label.slice(1))
        }));

        const connection = await Connect();
        try {
            for (const seat of parsedSeats) {
                const checkSql = `
                    SELECT ss.id, ss.status
                    FROM show_seats ss
                    INNER JOIN seats s ON ss.seat_id = s.id
                    WHERE ss.showtime_id = ${mysql.escape(showtimeId)}
                      AND s.row_label = ${mysql.escape(seat.rowLabel)}
                      AND s.seat_number = ${mysql.escape(seat.seatNumber)}
                    LIMIT 1
                `;

                const rows = await Query<RowDataPacket[]>(connection, checkSql, false);
                const seatRow = rows?.[0];
                if (!seatRow || seatRow.status !== 'AVAILABLE') {
                    return false;
                }
            }

            for (const seat of parsedSeats) {
                const holdSql = `
                    UPDATE show_seats ss
                    INNER JOIN seats s ON ss.seat_id = s.id
                    SET ss.status = 'HELD'
                    WHERE ss.showtime_id = ${mysql.escape(showtimeId)}
                      AND s.row_label = ${mysql.escape(seat.rowLabel)}
                      AND s.seat_number = ${mysql.escape(seat.seatNumber)}
                `;
                await Query<ResultSetHeader>(connection, holdSql, false);
            }

            return true;
        } finally {
            connection.end();
        }
    }

    async markSeatsBooked(showtimeId: number, seatIds: string[]): Promise<void> {
        const connection = await Connect();
        try {
            for (const label of seatIds) {
                const rowLabel = label.charAt(0).toUpperCase();
                const seatNumber = Number(label.slice(1));

                const sql = `
                    UPDATE show_seats ss
                    INNER JOIN seats s ON ss.seat_id = s.id
                    SET ss.status = 'BOOKED'
                    WHERE ss.showtime_id = ${mysql.escape(showtimeId)}
                      AND s.row_label = ${mysql.escape(rowLabel)}
                      AND s.seat_number = ${mysql.escape(seatNumber)}
                `;
                await Query<ResultSetHeader>(connection, sql, false);
            }
        } finally {
            connection.end();
        }
    }

    async releaseSeats(showtimeId: number, seatIds: string[]): Promise<void> {
        const connection = await Connect();
        try {
            for (const label of seatIds) {
                const rowLabel = label.charAt(0).toUpperCase();
                const seatNumber = Number(label.slice(1));

                const sql = `
                    UPDATE show_seats ss
                    INNER JOIN seats s ON ss.seat_id = s.id
                    SET ss.status = 'AVAILABLE'
                    WHERE ss.showtime_id = ${mysql.escape(showtimeId)}
                      AND s.row_label = ${mysql.escape(rowLabel)}
                      AND s.seat_number = ${mysql.escape(seatNumber)}
                `;
                await Query<ResultSetHeader>(connection, sql, false);
            }
        } finally {
            connection.end();
        }
    }
}

export class PricingService {
    async calculateSubtotal(tickets: TicketCounts): Promise<number> {
        const defaultPrices: TicketCounts = {
            adult: 12.0,
            senior: 10.0,
            child: 8.0
        };

        try {
            const connection = await Connect();
            const rows = await Query<RowDataPacket[]>(
                connection,
                `SELECT ticket_type, price FROM ticket_prices`,
                true
            );

            if (Array.isArray(rows) && rows.length > 0) {
                rows.forEach((r) => {
                    const key = String(r.ticket_type).toLowerCase() as keyof TicketCounts;
                    if (key in defaultPrices) {
                        defaultPrices[key] = Number(r.price);
                    }
                });
            }
        } catch {
        }

        return (
            tickets.adult * defaultPrices.adult +
            tickets.senior * defaultPrices.senior +
            tickets.child * defaultPrices.child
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
                    b.created_at AS booking_date,
                    b.status,
                    GROUP_CONCAT(t.seat_label ORDER BY t.seat_label SEPARATOR ',') AS seats,
                    SUM(CASE WHEN t.ticket_type = 'ADULT' THEN 1 ELSE 0 END) AS adult_count,
                    SUM(CASE WHEN t.ticket_type = 'SENIOR' THEN 1 ELSE 0 END) AS senior_count,
                    SUM(CASE WHEN t.ticket_type = 'CHILD' THEN 1 ELSE 0 END) AS child_count
                FROM bookings b
                INNER JOIN showtimes s ON b.showtime_id = s.id
                INNER JOIN movies m ON s.movie_id = m.id
                INNER JOIN showrooms sr ON s.showroom_id = sr.id
                LEFT JOIN tickets t ON t.booking_id = b.id
                WHERE b.customer_id = ${mysql.escape(customerId)}
                GROUP BY b.id
                ORDER BY b.created_at DESC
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
        totalAmount: number;
    }) {
        const bookingNumber = `BK-${Math.floor(100000 + Math.random() * 900000)}`;
        const connection = await Connect();

        try {
            // Fetch user record by ID or email
            const lookupSql = (data.customerId ?? data.userId)
                ? `SELECT * FROM users WHERE id = ${mysql.escape(data.customerId ?? data.userId)} LIMIT 1`
                : `SELECT * FROM users WHERE email = ${mysql.escape(data.email)} LIMIT 1`;

            const userRows = await Query<RowDataPacket[]>(connection, lookupSql, false);
            const userRow = userRows?.[0];

            if (!userRow) {
                throw new Error(`No registered user found for ${data.email}. Please log in first.`);
            }

            const resolvedUserId = Number(userRow.id);

            // Check if this user already has a matching row in `customers`
            const customerRows = await Query<RowDataPacket[]>(
                connection,
                `SELECT user_id FROM customers WHERE user_id = ${mysql.escape(resolvedUserId)} LIMIT 1`,
                false
            );

            if (!customerRows || customerRows.length === 0) {
                // Inspect `customers` columns dynamically so all NOT NULL columns get populated
                const colRows = await Query<RowDataPacket[]>(connection, `SHOW COLUMNS FROM customers`, false);
                const cols = new Set((colRows || []).map((c) => String(c.Field)));

                const insertCols: string[] = ['user_id'];
                const insertVals: string[] = [mysql.escape(resolvedUserId)];

                if (cols.has('first_name')) {
                    insertCols.push('first_name');
                    insertVals.push(mysql.escape(userRow.first_name || 'Guest'));
                }
                if (cols.has('last_name')) {
                    insertCols.push('last_name');
                    insertVals.push(mysql.escape(userRow.last_name || 'User'));
                }
                if (cols.has('email')) {
                    insertCols.push('email');
                    insertVals.push(mysql.escape(userRow.email || data.email));
                }
                if (cols.has('phone')) {
                    insertCols.push('phone');
                    insertVals.push(mysql.escape(userRow.phone || '000-000-0000'));
                }

                await Query<ResultSetHeader>(
                    connection,
                    `INSERT INTO customers (${insertCols.join(', ')}) VALUES (${insertVals.join(', ')})`,
                    false
                );
            }

            // Insert booking using verified customer_id (= customers.user_id)
            const sql = `
                INSERT INTO bookings (booking_number, customer_id, showtime_id, total_amount, status, confirmation_email)
                VALUES (
                    ${mysql.escape(bookingNumber)},
                    ${mysql.escape(resolvedUserId)},
                    ${mysql.escape(data.showtimeId)},
                    ${mysql.escape(data.totalAmount)},
                    'CONFIRMED',
                    ${mysql.escape(data.email)}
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
                SELECT seat_label
                FROM tickets
                WHERE booking_id = ${mysql.escape(bookingId)}
            `;
            const ticketRows = await Query<RowDataPacket[]>(connection, ticketSql, false);

            return {
                bookingId: Number(bookingRow.bookingId),
                showtimeId: Number(bookingRow.showtimeId),
                email: bookingRow.email,
                status: bookingRow.status,
                seatIds: ticketRows.map((t) => t.seat_label)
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
        seatIds: string[],
        tickets: TicketCounts
    ) {
        const tiers: Array<'ADULT' | 'SENIOR' | 'CHILD'> = [
            ...Array(tickets.adult).fill('ADULT'),
            ...Array(tickets.senior).fill('SENIOR'),
            ...Array(tickets.child).fill('CHILD')
        ];

        const generated = [];
        const connection = await Connect();

        try {
            for (let i = 0; i < seatIds.length; i++) {
                const seat = seatIds[i];
                const ticketType = tiers[i] || 'ADULT';
                const ticketCode = `TKT-${bookingId}-${i + 1}`;

                const sql = `
                    INSERT INTO tickets (booking_id, showtime_id, seat_label, ticket_type, ticket_code, status)
                    VALUES (
                        ${mysql.escape(bookingId)},
                        ${mysql.escape(showtimeId)},
                        ${mysql.escape(seat)},
                        ${mysql.escape(ticketType)},
                        ${mysql.escape(ticketCode)},
                        'ACTIVE'
                    )
                `;
                await Query<ResultSetHeader>(connection, sql, false);

                generated.push({
                    ticketCode,
                    seat,
                    ticketType,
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
            UPDATE tickets
            SET status = 'VOID'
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

    async holdSeats(showtimeId: number, seatIds: string[]) {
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

        // Create booking record FIRST so seats aren't locked if validation/FK fails
        const booking = await this.bookingService.createBookingRecord({
            customerId: order.customerId,
            userId: order.userId,
            email: order.email,
            showtimeId: order.showtimeId,
            totalAmount: summary.subtotal
        });

        await this.seatService.markSeatsBooked(order.showtimeId, order.seatIds);

        const generatedTickets = await this.ticketService.generateTickets(
            booking.bookingId,
            order.showtimeId,
            order.seatIds,
            order.tickets
        );

        await this.emailService.sendConfirmationEmail(
            order.email,
            booking.bookingNumber,
            summary.movieTitle,
            order.seatIds,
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
        await this.seatService.releaseSeats(booking.showtimeId, booking.seatIds);
        await this.bookingService.markBookingCancelled(bookingId);
        await this.emailService.sendCancellationEmail(booking.email, bookingId);

        return {
            success: true,
            bookingId,
            status: 'CANCELLED'
        };
    }
}
