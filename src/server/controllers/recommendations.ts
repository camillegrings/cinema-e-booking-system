import { NextFunction, Request, Response } from "express";
import logging from "../db/logging.js";
import { Connect, Query } from "../db/db.js";
import { format, Connection, RowDataPacket } from "mysql2";
import * as RecommendationService from '../../recommendation/index.js'
import type { FavoriteMovieRow, BookedMovieRow, CandidateMovieRow } from '../../recommendation/types.js'


const NAMESPACE = "Recommendations";
const LIMIT = 30;
const MAX_CANDIDATES = 100;

const toId = (value: unknown): number | null => {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : null;
};

// change the id if JWT stores user's id under a different key
const getUserId = (res: Response): number | null => toId(res.locals.jwt?.id);

const getFavoriteMovies = (connection: Connection, userId: number) => {
    let query = format(
        `SELECT m.id, m.title, m.genre, m.mpaa_rating, m.director, m.\`cast\`, m.synopsis
       FROM favorite_movies f
       JOIN movies m ON m.id = f.movie_id
      WHERE f.customer_id = ?
      ORDER BY f.date_added DESC
      LIMIT ?`,
        [userId, LIMIT],
    );

    return Query<FavoriteMovieRow[]>(connection, query, false);
};

const getBookedMovies = (connection: Connection, userId: number) => {
    let query = format(
        `SELECT m.id, m.title, m.genre, m.mpaa_rating, MAX(b.booking_date) AS last_booking
       FROM bookings b
       JOIN showtimes s ON s.id = b.showtime_id
       JOIN movies m ON m.id = s.movie_id
      WHERE b.customer_id = ? AND b.status = 'CONFIRMED'
      GROUP BY m.id, m.title, m.genre, m.mpaa_rating
      ORDER BY last_booking DESC
      LIMIT ?`,
        [userId, LIMIT],
    );

    return Query<BookedMovieRow[]>(connection, query, false);
};

const getCategoryPreferences = (connection: Connection, userId: number) => {
    const categoriesQuery = format(
        `SELECT pc.category
         FROM preferences p
         JOIN preference_categories pc ON pc.preference_id = p.id
        WHERE p.customer_id = ?`,
        [userId]
    );

    return Query<RowDataPacket[]>(connection, categoriesQuery, false)
};

const getRatingPreferences = (connection: Connection, userId: number) => {
    const ratingQuery = format(
        `SELECT pr.mpaa_rating
         FROM preferences p
         JOIN preference_ratings pr ON pr.preference_id = p.id
        WHERE p.customer_id = ?`,
        [userId]
    );

    return Query<RowDataPacket[]>(connection, ratingQuery, false)
};

const getCandidateMovies = (connection: Connection, userId: number) => {
    let query = format(
        `SELECT m.id, m.title, m.genre, m.mpaa_rating, m.director, m.\`cast\`,
            m.synopsis, m.status, m.release_date,
            COALESCE(a.total_tickets_sold, 0) AS popularity
       FROM movies m
       LEFT JOIN movie_booking_activity a ON a.movie_id = m.id
      WHERE m.id NOT IN (SELECT movie_id FROM favorite_movies WHERE customer_id = ?)
        AND m.id NOT IN (
              SELECT s.movie_id
                FROM bookings b
                JOIN showtimes s ON s.id = b.showtime_id
               WHERE b.customer_id = ? AND b.status = 'CONFIRMED')
        AND m.id NOT IN (
              SELECT movie_id FROM recommendations
               WHERE customer_id = ? AND dismissed = TRUE)
      ORDER BY (m.status = 'Currently Running') DESC, popularity DESC, m.release_date DESC
      LIMIT ?`,
        [userId, userId, userId, MAX_CANDIDATES],
    );

    return Query<CandidateMovieRow[]>(connection, query, false);
};

const getRecommendedMovies = (connection: Connection, ids: number[]) => {
    let query = format(
        'SELECT * FROM movies WHERE id IN (?)',
        [ids],
    );

    return Query<RowDataPacket[]>(connection, query, false);
};

const getRecommendations = (req: Request, res: Response, next: NextFunction) => {
    const userId = getUserId(res);

    if (userId === null) {
        return res.status(401).json({ message: "Please log in" });
    }

    Connect().then((connection) => {
        connection.beginTransaction((err) => {
            if (err) {
                throw err;
            }
            getFavoriteMovies(connection, userId).then((favorites) => {
                getBookedMovies(connection, userId).then((booked) => {
                    getCategoryPreferences(connection, userId).then((categories) => {
                        getRatingPreferences(connection, userId).then((ratings) => {
                            getCandidateMovies(connection, userId).then((candidates) => {
                                const preferences = {
                                    favoriteGenres: categories.map((r) => r.category),
                                    preferredRatings: ratings.map((r) => r.mpaa_rating),
                                }

                                RecommendationService.getRecommendations({ customerId: userId, favorites, booked, preferences, candidates }).then((recommendations) => {
                                    const ids = recommendations.map((r) => r.movieId);
                                    getRecommendedMovies(connection, ids).then((movies) => {
                                        const byId = new Map(movies.map((m) => [m.id, m]));

                                        return res.status(200).json(recommendations.flatMap((r) => {
                                            const movie = byId.get(r.movieId);
                                            return movie
                                                ? [{ score: r.score, reason: r.reason, movie: { ...movie } }]
                                                : [];
                                        }));
                                    })
                                })
                            })
                        })
                    })
                })
            }).catch((error) => {
                logging.error(NAMESPACE, error.message, error);
                return error
            })
        })
    }).catch((error) => {
        logging.error(NAMESPACE, error.message, error);
        return error
    });
};

export default {
    getRecommendations
};
