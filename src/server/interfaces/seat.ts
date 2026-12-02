export default interface IShowtimeSeatData {
	seat_id: number;
	row_label: string;
	seat_number: number;
	status: "AVAILABLE" | "HELD" | "BOOKED" | "UNAVAILABLE";
}
