import mysql, { RowDataPacket, ResultSetHeader } from 'mysql2';
import nodemailer from 'nodemailer';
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
    promoCode?: string;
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

export interface PricingBreakdown {
    unitPrices: TicketCounts;
    subtotal: number;
    taxAmount: number;
    bookingFee: number;
    discount: number;
    totalAmount: number;
    promotionId: number | null;
}

// Transaction

export async function runInTransaction<T> (
   work: (connection: mysql.Connection) => Promise<T>
): Promise<T> {
    const connection = await Connect();
    try {
        await Query<ResultSetHeader>(connection, 'START TRANSACTION', false);
        const result = await work(connection);
        await Query<ResultSetHeader>(connection, 'COMMIT', false);
        return result;
    } catch (err) {
        try {
            await Query<ResultSetHeader>(connection, 'ROLLBACK', false);
        } catch {
            // Ignore rollback errors if connection already closed
        }
        throw err;
    } finally {
        connection.end();
    }
}

function toSafeMoney(value: unknown, fallback = 0): number {
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? Number(num.toFixed(2)) : fallback;
}

export function normalizeTickets(raw?: Partial<TicketCounts>): TicketCounts {
    return {
        adult: Math.max(0, Math.floor(Number(raw?.adult) || 0)),
        senior: Math.max(0, Math.floor(Number(raw?.senior) || 0)),
        child: Math.max(0, Math.floor(Number(raw?.child) || 0))
    };
}

export class ShowtimeService {
    async getShowtimeDetails(
        showtimeId: number,
        existingConn?: mysql.Connection
    ): Promise<ShowtimeDetails> {
        const cleanId = Number(showtimeId);
        if (!Number.isInteger(cleanId) || cleanId <= 0) {
            throw new Error('A valid showtime ID is required.');
        }

        const connection = existingConn ?? (await Connect());
        const shouldEnd = !existingConn;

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
            WHERE s.id = ${mysql.escape(cleanId)}
            LIMIT 1
        `;

        const rows = await Query<RowDataPacket[]>(connection, sql, shouldEnd);
        const row = rows?.[0];

        if (!row) {
            throw new Error(`Showtime #${cleanId} was not found.`);
        }

        return {
            showtimeId: Number(row.showtimeId),
            movieId: Number(row.movieId),
            movieTitle: String(row.movieTitle),
            mpaaRating: String(row.mpaaRating),
            trailerImageUrl: row.trailerImageUrl ? String(row.trailerImageUrl) : '',
            showroomId: Number(row.showroomId),
            showroomName: String(row.showroomName),
            showTime:
                row.showTime instanceof Date
                    ? row.showTime.toISOString()
                    : String(row.showTime)
        };
    }
}

export class SeatService {
    async resolveShowSeats(
        connection: mysql.Connection,
        showtimeId: number,
        seatIds: Array<string | number>,
        lockForUpdate = false
    ): Promise<ResolvedSeat[]> {
        if (!Array.isArray(seatIds) || seatIds.length === 0) {
            throw new Error('At least one seat must be selected.');
        }

        const resolved: ResolvedSeat[] = [];
        const seenIds = new Set<number>();
        const lockClause = lockForUpdate ? 'FOR UPDATE' : '';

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
                    ${lockClause}
                `;
            } else {
                const match = seatStr.match(/^([A-Za-z]+)(\d+)$/);
                if (!match) {
                    throw new Error(`Invalid seat format: "${seatStr}".`);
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
                    ${lockClause}
                `;
            }

            const rows = await Query<RowDataPacket[]>(connection, checkSql, false);
            const row = rows?.[0];

            if (!row) {
                throw new Error(`Seat "${seatStr}" does not exist for showtime #${showtimeId}.`);
            }

            const showSeatId = Number(row.showSeatId);
            if (seenIds.has(showSeatId)) {
                throw new Error(`Duplicate seat "${row.label}" detected in order.`);
            }
            seenIds.add(showSeatId);

            resolved.push({
                showSeatId,
                label: String(row.label),
                status: String(row.status)
            });
        }

        return resolved;
    }

    async verifyAndHoldSeats(
        showtimeId: number,
        seatIds: Array<string | number>
    ): Promise<{ holdSessionId: string; seats: ResolvedSeat[] }> {
        return runInTransaction(async (connection) => {
            // Release any expired holds on this showtime first
            await Query<ResultSetHeader>(
                connection,
                `UPDATE show_seats
                 SET status = 'AVAILABLE', hold_session_id = NULL, hold_expires_at = NULL
                 WHERE showtime_id = ${mysql.escape(showtimeId)}
                   AND status = 'HELD'
                   AND hold_expires_at <= NOW()`,
                false
            );

            const seats = await this.resolveShowSeats(connection, showtimeId, seatIds, true);

            const unavailable = seats.find((s) => s.status !== 'AVAILABLE');
            if (unavailable) {
                throw new Error(`Seat ${unavailable.label} is no longer available.`);
            }

            const holdSessionId = `HOLD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

            for (const seat of seats) {
                await Query<ResultSetHeader>(
                    connection,
                    `UPDATE show_seats
                     SET status = 'HELD',
                         hold_session_id = ${mysql.escape(holdSessionId)},
                         hold_expires_at = DATE_ADD(NOW(), INTERVAL 10 MINUTE)
                     WHERE id = ${mysql.escape(seat.showSeatId)}
                       AND showtime_id = ${mysql.escape(showtimeId)}`,
                    false
                );
            }

            return { holdSessionId, seats };
        });
    }

    async markSeatsBooked(
        connection: mysql.Connection,
        showtimeId: number,
        seatIds: Array<string | number>
    ): Promise<ResolvedSeat[]> {
        // Clear any expired holds before checking availability
        await Query<ResultSetHeader>(
            connection,
            `UPDATE show_seats
             SET status = 'AVAILABLE', hold_session_id = NULL, hold_expires_at = NULL
             WHERE showtime_id = ${mysql.escape(showtimeId)}
               AND status = 'HELD'
               AND hold_expires_at <= NOW()`,
            false
        );

        const seats = await this.resolveShowSeats(connection, showtimeId, seatIds, true);

        for (const seat of seats) {
            if (seat.status === 'BOOKED' || seat.status === 'UNAVAILABLE') {
                throw new Error(`Seat ${seat.label} is already booked or unavailable.`);
            }
        }

        for (const seat of seats) {
            // Clear hold_session_id and hold_expires_at to NULL per show_seats CHECK constraint
            await Query<ResultSetHeader>(
                connection,
                `UPDATE show_seats
                 SET status = 'BOOKED',
                     hold_session_id = NULL,
                     hold_expires_at = NULL
                 WHERE id = ${mysql.escape(seat.showSeatId)}
                   AND showtime_id = ${mysql.escape(showtimeId)}`,
                false
            );
        }

        return seats;
    }

    async releaseSeatsByShowSeatIds(
        connection: mysql.Connection,
        showtimeId: number,
        showSeatIds: number[]
    ): Promise<void> {
        for (const showSeatId of showSeatIds) {
            await Query<ResultSetHeader>(
                connection,
                `UPDATE show_seats
                 SET status = 'AVAILABLE',
                     hold_session_id = NULL,
                     hold_expires_at = NULL
                 WHERE id = ${mysql.escape(showSeatId)}
                   AND showtime_id = ${mysql.escape(showtimeId)}`,
                false
            );
        }
    }
}

export class PricingService {
    async getUnitPrices(existingConn?: mysql.Connection): Promise<TicketCounts> {
        const prices: TicketCounts = {
            adult: 12.0,
            senior: 10.0,
            child: 8.0
        };

        const connection = existingConn ?? (await Connect());
        const shouldEnd = !existingConn;

        try {
            // Ensure FK target rows exist in ticket_prices
            await Query<ResultSetHeader>(
                connection,
                `INSERT IGNORE INTO ticket_prices (ticket_type, price)
                 VALUES ('ADULT', 12.00), ('SENIOR', 10.00), ('CHILD', 8.00)`,
                false
            );

            const rows = await Query<RowDataPacket[]>(
                connection,
                `SELECT ticket_type, price FROM ticket_prices`,
                false
            );

            if (Array.isArray(rows)) {
                for (const r of rows) {
                    const key = String(r.ticket_type).toLowerCase() as keyof TicketCounts;
                    const parsed = Number(r.price);
                    if (key in prices && Number.isFinite(parsed) && parsed >= 0) {
                        prices[key] = parsed;
                    }
                }
            }
        } finally {
            if (shouldEnd) {
                connection.end();
            }
        }

        return prices;
    }

    async calculateBreakdown(
        rawTickets: TicketCounts,
        promoCode?: string,
        existingConn?: mysql.Connection
    ): Promise<PricingBreakdown> {
        const tickets = normalizeTickets(rawTickets);
        const connection = existingConn ?? (await Connect());
        const shouldEnd = !existingConn;

        try {
            const unitPrices = await this.getUnitPrices(connection);

            const subtotal = toSafeMoney(
                tickets.adult * unitPrices.adult +
                    tickets.senior * unitPrices.senior +
                    tickets.child * unitPrices.child
            );

            // Read optional pricing_settings row (id = 1)
            let taxRate = 0;
            let bookingFee = 0;
            const settingsRows = await Query<RowDataPacket[]>(
                connection,
                `SELECT online_booking_fee, tax_rate FROM pricing_settings WHERE id = 1 LIMIT 1`,
                false
            );
            const settings = settingsRows?.[0];
            if (settings) {
                taxRate = Number(settings.tax_rate) || 0;
                bookingFee = toSafeMoney(settings.online_booking_fee, 0);
            }

            // Optional promotion code lookup
            let discount = 0;
            let promotionId: number | null = null;
            if (promoCode && promoCode.trim()) {
                const promoRows = await Query<RowDataPacket[]>(
                    connection,
                    `SELECT id, discount_percentage
                     FROM promotions
                     WHERE promo_code = ${mysql.escape(promoCode.trim())}
                       AND expiration_date >= CURDATE()
                     LIMIT 1`,
                    false
                );
                const promo = promoRows?.[0];
                if (promo) {
                    promotionId = Number(promo.id);
                    const pct = Number(promo.discount_percentage) || 0;
                    discount = toSafeMoney((subtotal * pct) / 100);
                }
            }

            const discountedSubtotal = Math.max(0, subtotal - discount);
            const taxAmount = toSafeMoney(discountedSubtotal * taxRate);
            const totalAmount = toSafeMoney(discountedSubtotal + taxAmount + bookingFee);

            return {
                unitPrices,
                subtotal,
                taxAmount,
                bookingFee,
                discount,
                totalAmount,
                promotionId
            };
        } finally {
            if (shouldEnd) {
                connection.end();
            }
        }
    }
}

export class BookingService {
    async resolveCustomerAccount(
        connection: mysql.Connection,
        customerId?: number,
        userId?: number,
        email?: string
    ): Promise<number> {
        const providedId = Number(customerId ?? userId);
        const lookupSql =
            Number.isInteger(providedId) && providedId > 0
                ? `SELECT id, email FROM users WHERE id = ${mysql.escape(providedId)} LIMIT 1`
                : email && email.trim()
                ? `SELECT id, email FROM users WHERE email = ${mysql.escape(email.trim())} LIMIT 1`
                : null;

        if (!lookupSql) {
            throw new Error('Please log in with a customer account before completing checkout.');
        }

        const userRows = await Query<RowDataPacket[]>(connection, lookupSql, false);
        const userRow = userRows?.[0];

        if (!userRow) {
            throw new Error('Registered user account not found. Please log in again.');
        }

        const resolvedUserId = Number(userRow.id);

        // Enforce DB trigger `customers_not_admin` before touching `customers`
        const adminRows = await Query<RowDataPacket[]>(
            connection,
            `SELECT user_id FROM admins WHERE user_id = ${mysql.escape(resolvedUserId)} LIMIT 1`,
            false
        );
        if (adminRows && adminRows.length > 0) {
            throw new Error('Admin accounts cannot book tickets. Please sign in as a customer.');
        }

        // Ensure a valid row exists in `customers` to satisfy `bookings_ibfk_1`
        const customerRows = await Query<RowDataPacket[]>(
            connection,
            `SELECT user_id FROM customers WHERE user_id = ${mysql.escape(resolvedUserId)} LIMIT 1`,
            false
        );

        if (!customerRows || customerRows.length === 0) {
            await Query<ResultSetHeader>(
                connection,
                `INSERT INTO customers (user_id, first_name, last_name, phone_number, status, is_verified)
                 VALUES (${mysql.escape(resolvedUserId)}, 'Customer', 'Member', '000-000-0000', 'ACTIVE', TRUE)`,
                false
            );
        }

        return resolvedUserId;
    }

    async createBookingRecord(
        connection: mysql.Connection,
        data: {
            customerId?: number;
            userId?: number;
            email: string;
            showtimeId: number;
            pricing: PricingBreakdown;
            paymentCardId?: number;
            lastFour?: string;
        }
    ) {
        const resolvedCustomerId = await this.resolveCustomerAccount(
            connection,
            data.customerId,
            data.userId,
            data.email
        );

        // Validate payment_card_id belongs to this customer if provided
        let validCardId: number | null = null;
        if (data.paymentCardId) {
            const cardRows = await Query<RowDataPacket[]>(
                connection,
                `SELECT id FROM payment_cards
                 WHERE id = ${mysql.escape(data.paymentCardId)}
                   AND customer_id = ${mysql.escape(resolvedCustomerId)}
                 LIMIT 1`,
                false
            );
            if (cardRows?.[0]?.id) {
                validCardId = Number(cardRows[0].id);
            }
        }

        const bookingNumber = `BK-${Math.floor(100000 + Math.random() * 900000)}`;
        const paymentRef = validCardId
            ? `CARD-${validCardId}`
            : data.lastFour
            ? `CARD-XXXX-${data.lastFour}`
            : `PAY-${Date.now()}`;

        const subtotal = toSafeMoney(data.pricing.subtotal, 0);
        const taxAmount = toSafeMoney(data.pricing.taxAmount, 0);
        const bookingFee = toSafeMoney(data.pricing.bookingFee, 0);
        const discount = toSafeMoney(data.pricing.discount, 0);
        const totalAmount = toSafeMoney(data.pricing.totalAmount, subtotal);

        const sql = `
            INSERT INTO bookings (
                booking_number,
                customer_id,
                showtime_id,
                payment_card_id,
                promotion_id,
                confirmation_email,
                status,
                subtotal,
                tax_amount,
                booking_fee,
                discount,
                total_amount,
                payment_reference
            )
            VALUES (
                ${mysql.escape(bookingNumber)},
                ${mysql.escape(resolvedCustomerId)},
                ${mysql.escape(data.showtimeId)},
                ${mysql.escape(validCardId)},
                ${mysql.escape(data.pricing.promotionId)},
                ${mysql.escape(data.email)},
                'CONFIRMED',
                ${mysql.escape(subtotal)},
                ${mysql.escape(taxAmount)},
                ${mysql.escape(bookingFee)},
                ${mysql.escape(discount)},
                ${mysql.escape(totalAmount)},
                ${mysql.escape(paymentRef)}
            )
        `;

        const result = await Query<ResultSetHeader>(connection, sql, false);

        return {
            bookingId: result.insertId,
            bookingNumber,
            status: 'CONFIRMED' as const,
            customerId: resolvedCustomerId,
            email: data.email,
            showtimeId: data.showtimeId,
            subtotal,
            totalAmount
        };
    }

    async getCustomerBookings(customerId: number) {
        const connection = await Connect();
        const sql = `
            SELECT 
                b.id,
                b.booking_number,
                m.title AS movie_title,
                sr.name AS showroom_name,
                s.show_time,
                b.subtotal,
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
            booking_number: String(r.booking_number),
            movie_title: String(r.movie_title),
            showroom_name: String(r.showroom_name),
            show_time:
                r.show_time instanceof Date
                    ? r.show_time.toISOString()
                    : String(r.show_time),
            selected_seats: r.seats ? String(r.seats).split(',') : [],
            tickets: {
                adult: Number(r.adult_count || 0),
                senior: Number(r.senior_count || 0),
                child: Number(r.child_count || 0)
            },
            subtotal: Number(r.subtotal || 0),
            total_amount: Number(r.total_amount || 0),
            booking_date:
                r.booking_date instanceof Date
                    ? r.booking_date.toISOString()
                    : String(r.booking_date),
            status: String(r.status)
        }));
    }

    async getBookingById(connection: mysql.Connection, bookingId: number) {
        const bookingSql = `
            SELECT id AS bookingId, showtime_id AS showtimeId, confirmation_email AS email, status, total_amount AS totalAmount
            FROM bookings
            WHERE id = ${mysql.escape(bookingId)}
            LIMIT 1
            FOR UPDATE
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
            email: bookingRow.email ? String(bookingRow.email) : '',
            status: String(bookingRow.status),
            totalAmount: Number(bookingRow.totalAmount || 0),
            showSeatIds: (ticketRows || []).map((t) => Number(t.show_seat_id))
        };
    }

    async markBookingCancelled(
        connection: mysql.Connection,
        bookingId: number,
        refundAmount: number
    ): Promise<void> {
        const sql = `
            UPDATE bookings
            SET status = 'CANCELLED',
                refund_amount = ${mysql.escape(toSafeMoney(refundAmount, 0))}
            WHERE id = ${mysql.escape(bookingId)}
        `;
        await Query<ResultSetHeader>(connection, sql, false);
    }
}

export class TicketService {
    async generateTickets(
        connection: mysql.Connection,
        bookingId: number,
        showtimeId: number,
        resolvedSeats: ResolvedSeat[],
        rawTickets: TicketCounts,
        unitPrices: TicketCounts
    ) {
        const tickets = normalizeTickets(rawTickets);
        const tiers: Array<{ type: 'ADULT' | 'SENIOR' | 'CHILD'; price: number }> = [
            ...Array(tickets.adult).fill({ type: 'ADULT', price: unitPrices.adult }),
            ...Array(tickets.senior).fill({ type: 'SENIOR', price: unitPrices.senior }),
            ...Array(tickets.child).fill({ type: 'CHILD', price: unitPrices.child })
        ];

        const generated = [];

        for (let i = 0; i < resolvedSeats.length; i++) {
            const seat = resolvedSeats[i]!;
            const tier = tiers[i] ?? { type: 'ADULT' as const, price: unitPrices.adult };
            const safePrice = toSafeMoney(tier.price, 0);

            const sql = `
                INSERT INTO tickets (booking_id, showtime_id, show_seat_id, ticket_type, price)
                VALUES (
                    ${mysql.escape(bookingId)},
                    ${mysql.escape(showtimeId)},
                    ${mysql.escape(seat.showSeatId)},
                    ${mysql.escape(tier.type)},
                    ${mysql.escape(safePrice)}
                )
            `;
            const res = await Query<ResultSetHeader>(connection, sql, false);

            generated.push({
                ticketId: res.insertId,
                ticketCode: `TKT-${res.insertId}`,
                seat: seat.label,
                showSeatId: seat.showSeatId,
                ticketType: tier.type,
                price: safePrice,
                showtimeId
            });
        }

        return generated;
    }

    async deleteTicketsForBooking(
        connection: mysql.Connection,
        bookingId: number
    ): Promise<void> {
        // Deleting ticket rows frees UNIQUE(show_seat_id) so cancelled seats can be rebooked
        const sql = `
            DELETE FROM tickets
            WHERE booking_id = ${mysql.escape(bookingId)}
        `;
        await Query<ResultSetHeader>(connection, sql, false);
    }
}

export class EmailService {
    private transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS
        }
    });

    async sendConfirmationEmail(
        to: string,
        bookingNumber: string,
        movieTitle: string,
        seats: string[],
        total: number
    ) {
        if (!to) return;

        if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
            console.log(
                `[EmailService] Confirmation ${bookingNumber} -> ${to}: ${movieTitle} | Seats: ${seats.join(', ')} | Total: $${total.toFixed(2)}`
            );
            return;
        }

        try {
            await this.transporter.sendMail({
                from: `"Cinema Booking" <${process.env.EMAIL_USER}>`,
                to,
                subject: `Booking Confirmed: ${movieTitle} (${bookingNumber})`,
                html: `
                    <h2>Your Movie Tickets Are Confirmed!</h2>
                    <p><strong>Booking Reference:</strong> ${bookingNumber}</p>
                    <p><strong>Movie:</strong> ${movieTitle}</p>
                    <p><strong>Seats:</strong> ${seats.join(', ')}</p>
                    <p><strong>Total Paid:</strong> $${total.toFixed(2)}</p>
                `
            });
        } catch (err) {
            // Never roll back a confirmed booking if SMTP fails
            console.error('[EmailService] Failed to send confirmation email:', err);
        }
    }

    async sendCancellationEmail(to: string, bookingId: number) {
        if (!to) return;

        if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
            console.log(`[EmailService] Cancellation notice for booking #${bookingId} -> ${to}`);
            return;
        }

        try {
            await this.transporter.sendMail({
                from: `"Cinema Booking" <${process.env.EMAIL_USER}>`,
                to,
                subject: `Booking Cancelled (#${bookingId})`,
                html: `<p>Your booking (#${bookingId}) has been cancelled and your seats have been released.</p>`
            });
        } catch (err) {
            console.error('[EmailService] Failed to send cancellation email:', err);
        }
    }
}