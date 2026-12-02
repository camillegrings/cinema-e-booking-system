import { Router } from "express";
import { BookingController } from "../controllers/BookingController.js";

const router = Router();

router.post("/checkout", BookingController.checkout);
router.post("/:bookingId/cancel", BookingController.cancel); // not used
router.get("/user/:userId", BookingController.getCustomerBookings);

export default router;
