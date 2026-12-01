import { Router } from 'express';
import { BookingController } from '../controllers/BookingController.js';

const router = Router();

router.post('/hold', BookingController.holdSeats);
router.post('/summary', BookingController.getSummary);
router.post('/checkout', BookingController.checkout);
router.post('/:bookingId/cancel', BookingController.cancel);
router.get('/user/:userId', BookingController.getCustomerBookings);

export default router;