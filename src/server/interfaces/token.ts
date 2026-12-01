export default interface IToken {
	id: number;
	user_id: number;
	purpose: string;
	token: string;
	expires_at: Date;
	used: boolean;
}
