import {
	ShowtimeService,
	SeatService,
	PricingService,
	BookingService,
	TicketService,
	EmailService,
	OrderInput,
	PaymentInput,
	normalizeTickets,
	runInTransaction,
} from "../services/bookingSubsystems.js";

export class BookingFacade {
	private showtimeService = new ShowtimeService();
	private seatService = new SeatService();
	private pricingService = new PricingService();
	private bookingService = new BookingService();
	private ticketService = new TicketService();
	private emailService = new EmailService();

	async checkout(order: OrderInput, payment: PaymentInput) {
		const tickets = normalizeTickets(order.tickets);
		const totalTickets = tickets.adult + tickets.senior + tickets.child;

		if (!order.email || !order.email.includes("@")) {
			throw new Error("A valid confirmation email address is required.");
		}

		if (
			!Array.isArray(order.seatIds) ||
			totalTickets < 1 ||
			order.seatIds.length !== totalTickets
		) {
			throw new Error("Ticket count must match the number of selected seats.");
		}

		// Execute all database writes inside a single atomic transaction
		const txResult = await runInTransaction(async (connection) => {
			const showtime = await this.showtimeService.getShowtimeDetails(
				order.showtimeId,
				connection,
			);

			const pricing = await this.pricingService.calculateBreakdown(
				tickets,
				order.promoCode,
				connection,
			);

			// 1. Lock and mark seats BOOKED (also resolves exact show_seats.id values)
			const resolvedSeats = await this.seatService.markSeatsBooked(
				connection,
				showtime.showtimeId,
				order.seatIds,
			);

			// 2. Verify customer account & insert booking record
			const booking = await this.bookingService.createBookingRecord(
				connection,
				{
					customerId: order.customerId,
					userId: order.userId,
					email: order.email.trim(),
					showtimeId: showtime.showtimeId,
					pricing,
					paymentCardId: payment?.savedCardId,
					lastFour: payment?.lastFour,
				},
			);

			// 3. Generate ticket rows referencing bookings(id, showtime_id) & show_seats(id, showtime_id)
			const generatedTickets = await this.ticketService.generateTickets(
				connection,
				booking.bookingId,
				showtime.showtimeId,
				resolvedSeats,
				tickets,
				pricing.unitPrices,
			);

			return {
				showtime,
				pricing,
				resolvedSeats,
				booking,
				generatedTickets,
			};
		});

		// Send confirmation email outside the DB transaction so SMTP issues never roll back a valid purchase
		await this.emailService.sendConfirmationEmail(
			order.email.trim(),
			txResult.booking.bookingNumber,
			txResult.showtime.movieTitle,
			txResult.resolvedSeats.map((s) => s.label),
			txResult.pricing.totalAmount,
		);

		return {
			bookingId: txResult.booking.bookingId,
			bookingNumber: txResult.booking.bookingNumber,
			status: txResult.booking.status,
			summary: {
				showtimeId: txResult.showtime.showtimeId,
				movieTitle: txResult.showtime.movieTitle,
				showroom: txResult.showtime.showroomName,
				showTime: txResult.showtime.showTime,
				selectedSeats: txResult.resolvedSeats.map((s) => s.label),
				tickets,
				subtotal: txResult.pricing.subtotal,
				taxAmount: txResult.pricing.taxAmount,
				bookingFee: txResult.pricing.bookingFee,
				discount: txResult.pricing.discount,
				totalAmount: txResult.pricing.totalAmount,
			},
			tickets: txResult.generatedTickets,
			paymentMethod: payment?.method || "NEW",
		};
	}

	async cancel(bookingId: number) {
		const cancelResult = await runInTransaction(async (connection) => {
			const booking = await this.bookingService.getBookingById(
				connection,
				bookingId,
			);
			if (!booking) {
				throw new Error(`Booking #${bookingId} not found.`);
			}
			if (booking.status === "CANCELLED") {
				throw new Error(`Booking #${bookingId} is already cancelled.`);
			}

			await this.ticketService.deleteTicketsForBooking(connection, bookingId);
			await this.seatService.releaseSeatsByShowSeatIds(
				connection,
				booking.showtimeId,
				booking.showSeatIds,
			);
			await this.bookingService.markBookingCancelled(
				connection,
				bookingId,
				booking.totalAmount,
			);

			return booking;
		});

		await this.emailService.sendCancellationEmail(
			cancelResult.email,
			bookingId,
		);

		return {
			success: true,
			bookingId,
			status: "CANCELLED",
		};
	}

	async getCustomerBookings(customerId: number) {
		return this.bookingService.getCustomerBookings(customerId);
	}
}
