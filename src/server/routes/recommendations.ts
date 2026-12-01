import express from "express";
import controller from "../controllers/recommendations.js";
import { extractJWT } from '../middleware/extractJWT.js'

const router = express.Router();

router.get("/", extractJWT, controller.getRecommendations);

export default router;
