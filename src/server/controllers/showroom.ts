import { NextFunction, Request, Response } from "express";
import logging from "../db/logging.js";
import { Connect, Query } from "../db/db.js";
import { QueryResult, RowDataPacket, format } from "mysql2";
import IShowtimeSeatData from "../interfaces/seat.js";

const NAMESPACE = "Showroom";

const toId = (value: unknown): number | null => {
	const n = Number(value);
	return Number.isInteger(n) && n > 0 ? n : null;
};

const getAllShowrooms = (req: Request, res: Response, next: NextFunction) => {
	const query = `
        SELECT
            s.id,
            s.theater_id,
            s.name,
            s.seat_count,
            t.name AS theater_name,
            t.location AS theater_location
        FROM showrooms s
        INNER JOIN theaters t
            ON s.theater_id = t.id
        ORDER BY t.name ASC, s.name ASC
    `;

	Connect()
		.then((connection) => {
			Query<QueryResult>(connection, query)
				.then((showrooms) => {
					return res.status(200).json({
						showrooms: showrooms as RowDataPacket[],
					});
				})
				.catch((error) => {
					logging.error(NAMESPACE, error.message, error);

					return res.status(500).json({
						message: error.message,
						error,
					});
				});
		})
		.catch((error) => {
			logging.error(NAMESPACE, error.message, error);

			return res.status(500).json({
				message: error.message,
				error,
			});
		});
};

const getSeats = (req: Request, res: Response, next: NextFunction) => {
	const id = toId(req.params.id);

	logging.info(NAMESPACE, "", id);

	const query = `SELECT s.id, s.row_label, s.seat_number, ss.status FROM show_seats ss INNER JOIN seats s ON ss.seat_id = s.id WHERE ss.showtime_id = ${id}`;

	Connect()
		.then((connection) => {
			Query<IShowtimeSeatData[]>(connection, query)
				.then((showtime_seats) => {
					return res.status(200).json({ showtime_seats });
				})
				.catch((error) => {
					logging.error(NAMESPACE, error.message, error);

					return res.status(500).json({
						message: error.message,
						error,
					});
				});
		})
		.catch((error) => {
			logging.error(NAMESPACE, error.message, error);

			return res.status(500).json({
				message: error.message,
				error,
			});
		});
};

export default {
	getAllShowrooms,
	getSeats,
};
