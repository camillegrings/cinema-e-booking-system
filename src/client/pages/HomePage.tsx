import React, { useState, useEffect } from "react";
import { Movie } from "../types/movie.js";
import { RecommendationItem } from "../types/recommendations.js";
import { SearchFilterBar } from "../components/SearchFilterBar.js";
import { MovieCard } from "../components/MovieCard.js";
import { Header } from "../components/Header.js";
import { useAuth } from "../context/AuthContext.js";
import "./HomePage.css";

const HomePage: React.FC = () => {
    const { isAuthenticated, user, token } = useAuth();
    const [movies, setMovies] = useState<Movie[]>([]);
    const [recommendations, setRecommendations] = useState<RecommendationItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState("");
    const [selectedGenre, setSelectedGenre] = useState("ALL");

    useEffect(() => {
        const headers = isAuthenticated ? { "Authorization": `Bearer ${token}` } : undefined

        fetch("http://localhost:3000/movies/get/all", {
            headers: headers,
        })
            .then((res) => {
                if (!res.ok) throw new Error(`HTTP Error: ${res.status}`);
                return res.json();
            })
            .then((data: Movie[]) => {
                console.log("Movies fetched successfully:", data);
                setMovies(data);
                setLoading(false);
            })
            .catch((err) => {
                console.error("Error fetching movies:", err);
                setLoading(false);
            });
    }, [isAuthenticated]);

    useEffect(() => {
        if (isAuthenticated) {
            fetch("http://localhost:3000/recommendations", {
                headers: { "Authorization": `Bearer ${token}` },
            })
                .then((res) => {
                    if (!res.ok) throw new Error(`HTTP Error: ${res.status}`);
                    return res.json();
                })
                .then((data) => {
                    console.log("Recommendations fetched successfully:", data);
                    setRecommendations(data)
                })
                .catch((err) => {
                    console.error("Error fetching recommendations:", err);
                });
        }
    }, [isAuthenticated]);

    // Filter by search bar input and genre selection safely
    const filteredMovies = movies.filter((movie) => {
        const title = movie.title || "";
        const genre = movie.genre || "";

        const matchesTitle = title
            .toLowerCase()
            .includes((searchTerm || "").toLowerCase());

        const matchesGenre =
            !selectedGenre ||
            selectedGenre.toUpperCase() === "ALL" ||
            genre.toLowerCase() === selectedGenre.toLowerCase();

        return matchesTitle && matchesGenre;
    });

    // Categorize movies by status column from database schema
    const currentlyRunning = filteredMovies.filter(
        (m) => m.status === "Currently Running"
    );

    const comingSoon = filteredMovies.filter(
        (m) => m.status === "Coming Soon"
    );

    if (loading) {
        return (
            <div style={{ textAlign: "center", padding: "3rem" }}>
                Loading catalog...
            </div>
        );
    }

    return (
        <div className="homepage-container">
            <Header />
            {isAuthenticated && user?.name && <h2 className="homepage-welcome-user">Welcome, {user.name}!</h2>}

            <SearchFilterBar
                searchTerm={searchTerm}
                setSearchTerm={setSearchTerm}
                selectedGenre={selectedGenre}
                setSelectedGenre={setSelectedGenre}
            />

            {filteredMovies.length === 0 ? (
                <div className="no-results">
                    <h3>No movies found matching your criteria.</h3>
                </div>
            ) : (
                <>
                    <section className="movie-section">
                        <h2 className="section-title running">Currently Running</h2>
                        {currentlyRunning.length === 0 ? (
                            <p style={{ color: "#888" }}>No currently running movies.</p>
                        ) : (
                            <div className="movie-grid">
                                {currentlyRunning.map((movie) => (
                                    <MovieCard key={movie.id} movie={movie} />
                                ))}
                            </div>
                        )}
                    </section>

                    <section className="movie-section">
                        <h2 className="section-title coming">Coming Soon</h2>
                        {comingSoon.length === 0 ? (
                            <p style={{ color: "#888" }}>No upcoming movies.</p>
                        ) : (
                            <div className="movie-grid">
                                {comingSoon.map((movie) => (
                                    <MovieCard key={movie.id} movie={movie} />
                                ))}
                            </div>
                        )}
                    </section>
                    {isAuthenticated && (
                        <section className="movie-section">
                            <h2 className="section-title coming">You May Also Like...</h2>
                            {recommendations.length === 0 ? (
                                <p style={{ color: "#888" }}>No recommendations available.</p>
                            ) : (
                                <div className="movie-grid">
                                    {recommendations.map((recommendations) => (
                                        <MovieCard key={recommendations.movie.id} movie={recommendations.movie} />
                                    ))}
                                </div>
                            )}
                        </section>
                    )}
                </>
            )}
        </div>
    );
};

export { HomePage };