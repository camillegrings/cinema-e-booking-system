import { createTransport } from "nodemailer";
import logging from "../db/logging.js";

const NAMESPACE = "Email";

const transporter = createTransport({
	host: process.env.SMTP_SERVER,
	port: process.env.SMTP_PORT,
	auth: {
		user: process.env.SMTP_LOGIN,
		pass: process.env.SMTP_KEY,
	},
});

const fromEmail = `Cinema E-Booking System <rclaw0341@gmail.com>`;

export async function send(
	toEmail: string,
	subject: string,
	message: string,
): Promise<void> {
	transporter.sendMail(
		{
			from: `${fromEmail}`,
			to: `${toEmail}`,
			subject: `${subject}`,
			html: `${message}`,
		},
		(error, info) => {
			if (error) {
				logging.error(NAMESPACE, "Email failed to send.", error);
				return error;
			}
			logging.info(NAMESPACE, "Email sent successfully.", info);
		},
	);
}
