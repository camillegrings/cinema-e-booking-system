import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext.js';
import './BookingHistory.css';

interface BookingRecord {
    id?: number;
    booking_number: string;
    movie_title: string;
    showroom_name: string;
    show_time: string;
    selected_seats: string[];
    tickets?: {
        adult: number;
        senior: number;
        child: number;
    };
    total_amount: number;
    booking_date: string;
    status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
}

export const BookingHistory: React.FC = () => {
    const { user, token } = useAuth();
    const [bookings, setBookings] = useState<BookingRecord[]>([]);
    const [loading, setLoading] = useState<boolean>(true);

    useEffect(() => {
        if (!user) {
            setLoading(false);
            return;
        }

        const storageKey = `user_bookings_${user.id || user.email}`;
        const localRaw = localStorage.getItem(storageKey);
        const localBookings: BookingRecord[] = localRaw ? JSON.parse(localRaw) : [];

        fetch(`http://localhost:3000/bookings/user/${user.id}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {}
        })
            .then((res) => (res.ok ? res.json() : []))
            .then((dbBookings: BookingRecord[]) => {
                const validDb = Array.isArray(dbBookings) ? dbBookings : [];
                const seen = new Set(validDb.map((b) => b.booking_number));
                const merged = [
                    ...validDb,
                    ...localBookings.filter((lb) => !seen.has(lb.booking_number))
                ];
                setBookings(merged);
                setLoading(false);
            })
            .catch(() => {
                setBookings(localBookings);
                setLoading(false);
            });
    }, [user, token]);

    const formatDateTime = (dateStr: string) => {
        if (!dateStr) return 'N/A';
        const d = new Date(dateStr.includes('T') ? dateStr : dateStr.replace(' ', 'T'));
        if (isNaN(d.getTime())) return dateStr;
        return d.toLocaleDateString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit'
        });
    };

    if (loading) {
        return <div className="history-loading">Loading booking history...</div>;
    }

    return (
        <section className="booking-history-section">
            <h3 className="history-section-title">Order & Ticket History</h3>

            {bookings.length === 0 ? (
                <div className="history-empty-card">
                    <p>You haven't booked any movie tickets yet.</p>
                </div>
            ) : (
                <div className="history-cards-list">
                    {bookings.map((b) => (
                        <div key={b.booking_number} className="history-card">
                            <div className="history-card-header">
                                <div>
                                    <span className="history-ref">Ref: {b.booking_number}</span>
                                    <h4 className="history-movie-title">{b.movie_title}</h4>
                                </div>
                                <span className={`history-status-badge ${b.status.toLowerCase()}`}>
                                    {b.status}
                                </span>
                            </div>

                            <div className="history-details-grid">
                                <div className="history-detail-item">
                                    <span className="detail-caption">Showtime & Hall</span>
                                    <span>{b.showroom_name} • {formatDateTime(b.show_time)}</span>
                                </div>

                                <div className="history-detail-item">
                                    <span className="detail-caption">Seats</span>
                                    <span className="history-seats">
                                        {Array.isArray(b.selected_seats) ? b.selected_seats.join(', ') : b.selected_seats}
                                    </span>
                                </div>

                                {b.tickets && (
                                    <div className="history-detail-item">
                                        <span className="detail-caption">Tickets</span>
                                        <span>
                                            {[
                                                b.tickets.adult > 0 ? `${b.tickets.adult} Adult` : '',
                                                b.tickets.senior > 0 ? `${b.tickets.senior} Senior` : '',
                                                b.tickets.child > 0 ? `${b.tickets.child} Child` : ''
                                            ].filter(Boolean).join(', ')}
                                        </span>
                                    </div>
                                )}

                                <div className="history-detail-item">
                                    <span className="detail-caption">Total Paid</span>
                                    <strong className="history-price">${Number(b.total_amount).toFixed(2)}</strong>
                                </div>
                            </div>

                            <div className="history-card-footer">
                                <span>Purchased on {formatDateTime(b.booking_date)}</span>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </section>
    );
}