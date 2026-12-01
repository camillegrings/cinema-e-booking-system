import type { RowDataPacket } from 'mysql2/promise';

export const REASONS = ['FAVORITES', 'USER_PREFERENCES', 'BOOKING_ACTIVITY', 'AGGREGATED_ACTIVITY'] as const;
export type Reason = (typeof REASONS)[number];

export interface FavoriteMovieRow extends RowDataPacket {
    id: number;
    title: string;
    genre: string | null;
    mpaa_rating: string | null;
    director: string | null;
    cast: string | null;
    synopsis: string | null;
}

export interface BookedMovieRow extends RowDataPacket {
    id: number;
    title: string;
    genre: string | null;
    mpaa_rating: string | null;
    last_booking: Date;
}

export interface CandidateMovieRow extends FavoriteMovieRow {
    status: string;
    release_date: Date | null;
    popularity: number | string;
}

export interface Preferences {
    favoriteGenres: string[];
    preferredRatings: string[];
}

export interface RecommendationItem {
    movieId: number;
    score: number;
    reason: Reason;
}

export interface AiItem {
    movie_id: number;
    score: number;
    reason: string;
}

export interface AskGeminiParams {
    favorites: FavoriteMovieRow[];
    booked: BookedMovieRow[];
    preferences: Preferences;
    candidates: CandidateMovieRow[];
}

export interface GetRecommendations {
    customerId: number;
    favorites: FavoriteMovieRow[];
    booked: BookedMovieRow[];
    preferences: Preferences;
    candidates: CandidateMovieRow[];
}