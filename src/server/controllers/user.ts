import { NextFunction, Request, Response } from "express";
import bcryptjs from "bcryptjs";
import logging from "../db/logging.js";
import signJWT from "../middleware/signJWT.js";
import { Connect, Query } from "../db/db.js";
import { QueryResult } from "mysql2";
import { send } from "../middleware/email.js";
import IUser from "../interfaces/user.js";
import IToken from "../interfaces/token.js";
import IMySQLResult from "../interfaces/result.js";
import { randomInt } from "crypto";
import ICustomer from "../interfaces/customer.js";

const NAMESPACE = "User";

const validateToken = (req: Request, res: Response, next: NextFunction) => {
	logging.info(NAMESPACE, "Token validated, user authorized.");

	return res.status(200).json({
		message: "User validated",
	});
};

async function sendVerificationCode(
	toEmail: string,
	verificationCode: string,
): Promise<void> {
	const subject = "Verify your email";
	const msg = `<p>Your verification code is <strong>${verificationCode}</strong>. This code will be valid for 10 minutes.</p>`;

	send(toEmail, subject, msg);
}

async function sendPasswordResetCode(
	toEmail: string,
	verificationCode: string,
): Promise<void> {
	const subject = "Password reset";
	const msg = `<p>You requested to reset your password. Your verification code is <strong>${verificationCode}</strong>. This code will be valid for 10 minutes.<br>If you did not request a password reset, ignore this email.</p>`;

	send(toEmail, subject, msg);
}

const requestVerificationCode = (
	req: Request,
	res: Response,
	next: NextFunction,
) => {
	let { email } = req.body;

	let query = `SELECT * FROM users WHERE email = "${email}" LIMIT 1`;

	Connect().then((connection) => {
		connection.beginTransaction((err) => {
			if (err) {
				throw err;
			}
			Query<IMySQLResult>(connection, query, false)
				.then((users) => {
					const verificationCode = randomInt(100000, 999999).toString();
					var date = new Date();
					date.setMinutes(date.getMinutes() + 10);

					let query = `INSERT INTO verification_tokens (user_id, token, purpose, expires_at, used) VALUES (${users[0].id}, "${verificationCode}", "REGISTRATION", "${date.toISOString().slice(0, 19).replace("T", " ")}", FALSE)`;

					Query<IMySQLResult>(connection, query, false).then(() => {
						sendVerificationCode(email, verificationCode);
						logging.info(NAMESPACE, "Verification code sent.");

						connection.commit((err) => {
							if (err) {
								connection.rollback(() => {
									throw err;
								});
							}
						});
						connection.end();
						return res.status(200).json({
							message: "Email sent",
						});
					});
				})
				.catch((error) => {
					connection.rollback(() => {
						logging.error(NAMESPACE, error.message, error);

						return res.status(500).json({
							message: error.message,
							error,
						});
					});
				});
		});
	});
};

const requestResetPasswordCode = (
	req: Request,
	res: Response,
	next: NextFunction,
) => {
	let { email } = req.body;

	let query = `SELECT * FROM users WHERE email = "${email}" LIMIT 1`;

	Connect().then((connection) => {
		connection.beginTransaction((err) => {
			if (err) {
				throw err;
			}
			Query<IMySQLResult>(connection, query, false)
				.then((users) => {
					const verificationCode = randomInt(100000, 999999).toString();
					var date = new Date();
					date.setMinutes(date.getMinutes() + 10);

					let query = `INSERT INTO verification_tokens (user_id, token, purpose, expires_at, used ) VALUES (${users[0].id}, "${verificationCode}", "PASSWORD_RESET", "${date.toISOString().slice(0, 19).replace("T", " ")}", FALSE)`;

					Query<IMySQLResult>(connection, query, false).then(() => {
						sendPasswordResetCode(email, verificationCode);
						logging.info(NAMESPACE, "Verification code sent.");

						connection.commit((err) => {
							if (err) {
								connection.rollback(() => {
									throw err;
								});
							}
						});
						connection.end();
						return res.status(200).json({
							message: "Email sent",
						});
					});
				})
				.catch((error) => {
					connection.rollback(() => {
						logging.error(NAMESPACE, error.message, error);

						return res.status(500).json({
							message: error.message,
							error,
						});
					});
				});
		});
	});
};

const verifyEmail = (req: Request, res: Response, next: NextFunction) => {
	let { verification_code } = req.body;

	let query = `SELECT * FROM verification_tokens WHERE token = "${verification_code}" LIMIT 1`;

	Connect().then((connection) => {
		connection.beginTransaction((err) => {
			if (err) {
				throw err;
			}
			Query<IToken[]>(connection, query, false).then((token) => {
				if (!token.length) {
					return res.status(401).json({
						message: "Incorrect verification code.",
					});
				}

				if (token[0]?.used) {
					return res.status(401).json({
						message: "Verification code has already been used.",
					});
				}

				if (token[0]?.purpose != "REGISTRATION") {
					return res.status(401).json({
						message: "Incorrect verification code.",
					});
				}

				// if (!(token[0]?.expires_at < new Date(new Date()))) {
				// 	return res.status(401).json({
				// 		message: "Verification code has already expired.",
				// 	});
				// }

				let query = `SELECT * FROM users WHERE id = "${token[0]?.user_id}" LIMIT 1`;
				Query<IUser[]>(connection, query, false)
					.then((user) => {
						if (!user.length) {
							return res.status(401).json({
								message: "No user found.",
							});
						}

						let query = `UPDATE customers SET is_verified = TRUE WHERE user_id = "${user[0]?.id}"`;
						Query<QueryResult>(connection, query, false).then(() => {
							let query = `UPDATE verification_tokens SET used = TRUE WHERE token = "${verification_code}"`;
							Query<QueryResult>(connection, query, false).then(() => {
								logging.info(NAMESPACE, `User verification successful.`);

								connection.commit((err) => {
									if (err) {
										connection.rollback(() => {
											throw err;
										});
									}
								});
								connection.end();
								return res.status(200).json({
									message: "Email validated",
								});
							});
						});
					})
					.catch((error) => {
						connection.rollback(() => {
							logging.error(NAMESPACE, error.message, error);

							return res.status(401).json({
								message: "Verification token incorrect or expired.",
							});
						});
					});
			});
		});
	});
};

const resetPassword = (req: Request, res: Response, next: NextFunction) => {
	let { new_password, verification_code } = req.body;

	let query = `SELECT * FROM verification_tokens WHERE token = "${verification_code}" LIMIT 1`;

	Connect().then((connection) => {
		connection.beginTransaction((err) => {
			if (err) {
				throw err;
			}
			Query<IToken[]>(connection, query, false).then((token) => {
				if (!token.length) {
					return res.status(401).json({
						message: "Incorrect verification code.",
					});
				}

				if (token[0]?.used) {
					return res.status(401).json({
						message: "Verification code has already been used.",
					});
				}

				if (token[0]?.purpose != "PASSWORD_RESET") {
					return res.status(401).json({
						message: "Incorrect verification code.",
					});
				}

				// if (!(token[0]?.expires_at < new Date(new Date()))) {
				// 	return res.status(401).json({
				// 		message: "Verification code has already expired.",
				// 	});
				// }

				let query = `SELECT * FROM users WHERE id = "${token[0]?.user_id}" LIMIT 1`;
				Query<IUser[]>(connection, query, false)
					.then((user) => {
						if (!user.length) {
							return res.status(401).json({
								message: "No user found.",
							});
						}

						let query = `UPDATE customers SET is_verified = true WHERE user_id = "${user[0]?.id}"`;
						Query<QueryResult>(connection, query, false).then(() => {
							bcryptjs.hash(new_password, 10, (hashError, hash) => {
								if (hashError) {
									return res.status(401).json({
										message: hashError.message,
										error: hashError,
									});
								}
								let query = `UPDATE users SET password_hash = "${hash}" WHERE id = "${user[0]?.id}"`;
								Query<QueryResult>(connection, query, false).then(() => {
									let query = `UPDATE verification_tokens SET used = TRUE WHERE token = "${verification_code}"`;
									Query<QueryResult>(connection, query, false).then(() => {
										logging.info(NAMESPACE, `Password reset successful.`);

										connection.commit((err) => {
											if (err) {
												connection.rollback(() => {
													throw err;
												});
											}
										});
										connection.end();
										return res.status(200).json({
											message: "Password updated.",
										});
									});
								});
							});
						});
					})
					.catch((error) => {
						connection.rollback(() => {
							logging.error(NAMESPACE, error.message, error);

							return res.status(401).json({
								message: "Verification token incorrect or expired.",
							});
						});
					});
			});
		});
	});
};

const register = (req: Request, res: Response, next: NextFunction) => {
	let { email, firstName, lastName, phone, password, subscribedToPromos } =
		req.body;

	// const salt = await bcryptjs.genSalt(10);

	bcryptjs.hash(password, 10, (hashError, hash) => {
		if (hashError) {
			logging.error(NAMESPACE, hashError.message, "error");
			return res.status(401).json({
				message: hashError.message,
				error: hashError,
			});
		}

		let query = `INSERT INTO users (email, password_hash) VALUES ("${email}", "${hash}")`;

		Connect().then((connection) => {
			connection.beginTransaction((err) => {
				if (err) {
					throw err;
				}
				Query<IMySQLResult>(connection, query, false)
					.then((user) => {
						let query = `INSERT INTO customers (user_id, first_name, last_name, phone_number, subscribed_to_promos) VALUES (${user?.insertId}, "${firstName}", "${lastName}", "${phone}", "${subscribedToPromos ? 1 : 0}")`;

						Query<IMySQLResult>(connection, query, false).then((result) => {
							logging.info(NAMESPACE, `User ${result?.insertId} inserted.`);
							connection.commit((err) => {
								if (err) {
									connection.rollback(() => {
										throw err;
									});
								}
							});
							connection.end();
							return res.status(200).json({
								message: "Registration successful.",
							});
						});
					})
					.catch((error) => {
						connection.rollback(() => {
							logging.error(NAMESPACE, "Register failed.", error);

							return res.status(401).json({
								message: "Register failed.",
								error,
							});
						});
					});
			});
		});
	});
};

const login = (req: Request, res: Response, next: NextFunction) => {
	let { email, password } = req.body;

	let query = `SELECT * FROM user_accounts WHERE email = '${email}' LIMIT 1`;

	Connect().then((connection) => {
		connection.beginTransaction((err) => {
			if (err) {
				throw err;
			}
			Query<IUser[]>(connection, query, false)
				.then((user) => {
					if (!user.length) {
						return res.status(401).json({
							message: "Email or password is incorrect.",
						});
					}
					if (user[0]?.role == "CUSTOMER") {
						let query = `SELECT status, is_verified FROM customers WHERE user_id = ${user[0]?.id}`;

						Query<ICustomer[]>(connection, query, false).then((customer) => {
							if (!customer.length) {
								return res.status(401).json({
									message: "Something went wrong.",
								});
							}

							if (customer[0]?.is_verified == false) {
								return res.status(401).json({
									message: "User is either not verified or suspended.",
								});
							}
						});
					}
					bcryptjs.compare(password, user[0].password_hash, (error, result) => {
						if (error) {
							return res.status(401).json({
								message: "Unable to Sign In",
							});
						} else if (!result) {
							return res.status(401).json({
								message: "Email or password is incorrect.",
							});
						}
						if (result) {
							signJWT(user[0], (_error, token) => {
								if (_error) {
									return res.status(401).json({
										message: "Unable to Sign JWT",
										error: _error,
									});
								} else if (token) {
									connection.commit((err) => {
										if (err) {
											connection.rollback(() => {
												throw err;
											});
										}
									});
									connection.end();

									return res.status(200).json({
										message: "Auth Successful",
										token,
										user: user[0],
									});
								} else {
									return res.status(500);
								}
							});
						}
					});
				})
				.catch((error) => {
					connection.rollback(() => {
						logging.error(NAMESPACE, "Login failed.", error);

						return res.status(401).json({
							message: "Login failed.",
							error,
						});
					});
				});
		});
	});
};

const getAllUsers = (req: Request, res: Response, next: NextFunction) => {
	let query = `SELECT id FROM users`;

	Connect()
		.then((connection) => {
			Query<IUser[]>(connection, query)
				.then((users) => {
					return res.status(200).json({
						users,
						count: users.length,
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

export default {
	validateToken,
	register,
	login,
	getAllUsers,
	verifyEmail,
	requestVerificationCode,
	requestResetPasswordCode,
	resetPassword,
};
