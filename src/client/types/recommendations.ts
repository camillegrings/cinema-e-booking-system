import { Movie } from "./movie.js";

type Reason = ['FAVORITES', 'USER_PREFERENCES', 'BOOKING_ACTIVITY', 'AGGREGATED_ACTIVITY'];

export interface RecommendationItem {
    movie: Movie;
    score: number;
    reason: Reason;
}