import { createTransport } from "nodemailer";
import logging from "../db/logging.js";

const NAMESPACE = "Email";
const fromEmail = `Cinema E-Booking System <rclaw0341@gmail.com>`;

const transporter = createTransport({
	host: process.env.SMTP_SERVER,
	port: process.env.SMTP_PORT,
	auth: {
		user: process.env.SMTP_LOGIN,
		pass: process.env.SMTP_KEY,
	},
});

async function send(
	fromEmail: string = `Cinema E-Booking System <rclaw0341@gmail.com>`,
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

export async function sendVerificationCode(
	toEmail: string,
	verificationCode: string,
): Promise<void> {
	const subject = "Verify your email";
	const msg = `<p>Your verification code is <strong>${verificationCode}</strong>. This code will be valid for 10 minutes.</p>`;

	transporter.sendMail(
		{
			from: `${fromEmail}`,
			to: `${toEmail}`,
			subject: `${subject}`,
			html: `${msg}`,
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

export async function sendPasswordResetCode(
	toEmail: string,
	verificationCode: string,
): Promise<void> {
	const subject = "Password reset";
	const msg = `<p>You requested to reset your password. Your verification code is <strong>${verificationCode}</strong>. This code will be valid for 10 minutes.<br>If you did not request a password reset, ignore this email.</p>`;

	send(fromEmail, toEmail, subject, msg);
}

export async function sendProfileChangedEmail(
	toEmail: string,
	what: string,
): Promise<void> {
	const subject = "Your profile was updated";
	const msg = `<p>Your ${what} on Cinema E-Booking was changed on ${new Date().toLocaleString()}.</p>
        <p>If you did not make this change, please reset your password right away.</p>`;

	send(fromEmail, toEmail, subject, msg);
}
