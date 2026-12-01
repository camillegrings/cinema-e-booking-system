import {
    ShowtimeService,
    SeatService,
    PricingService,
    BookingService,
    TicketService,
    EmailService,
    OrderInput,
    PaymentInput
} from '../services/bookingSubsystems.js';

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

        await this.seatService.markSeatsBooked(order.showtimeId, order.seatIds);

        const booking = await this.bookingService.createBookingRecord({
            customerId: order.customerId,
            email: order.email,
            showtimeId: order.showtimeId,
            totalAmount: summary.subtotal
        });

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

    async getCustomerBookings(customerId: number) {
        return this.bookingService.getCustomerBookings(customerId);
    }
}