import { Request, Response } from 'express';
import { BookingFacade } from '../facades/BookingFacade.js';

const bookingFacade = new BookingFacade();

export class BookingController {
    static async holdSeats(req: Request, res: Response) {
        try {
            const { showtimeId, seatIds } = req.body;
            const result = await bookingFacade.holdSeats(Number(showtimeId), seatIds);
            return res.status(200).json(result);
        } catch (err: any) {
            return res.status(400).json({ message: err.message });
        }
    }

    static async getSummary(req: Request, res: Response) {
        try {
            const summary = await bookingFacade.getSummary(req.body);
            return res.status(200).json(summary);
        } catch (err: any) {
            return res.status(400).json({ message: err.message });
        }
    }

    static async checkout(req: Request, res: Response) {
        try {
            const { order, payment } = req.body;
            const receipt = await bookingFacade.checkout(order, payment);
            return res.status(201).json(receipt);
        } catch (err: any) {
            return res.status(400).json({ message: err.message });
        }
    }

    static async cancel(req: Request, res: Response) {
        try {
            const bookingId = Number(req.params.bookingId);
            const result = await bookingFacade.cancel(bookingId);
            return res.status(200).json(result);
        } catch (err: any) {
            return res.status(400).json({ message: err.message });
        }
    }

    static async getCustomerBookings(req: Request, res: Response) {
        try {
            const customerId = Number(req.params.customerId);
            const bookings = await bookingFacade.getCustomerBookings(customerId);
            return res.status(200).json(bookings);
        } catch (err: any) {
            return res.status(500).json({ message: err.message });
        }
    }
}