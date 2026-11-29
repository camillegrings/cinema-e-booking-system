xport interface CatalogMovie {
    id: number;
    title: string;
    genre?: string;
    category?: string;
    mpaa_rating: string;
    synopsis: string;
    trailer_image_url: string;
    status?: string;
}

export interface RecommendedMovie {
    movieId: number;
    title: string;
    reason: string;
    matchScore?: number;
}

export interface RecommendationRequestPayload {
    favoriteTitles: string[];
    preferredGenres: string[];
    availableCatalog: Array<{
        id: number;
        title: string;
        genre: string;
        mpaa_rating: string;
        synopsis: string;
    }>;
}

export const Recommendations = {
    async getRecommendations(
        favorites: CatalogMovie[],
        catalog: CatalogMovie[]
    ): Promise<RecommendedMovie[]> {
        const sanitizedPayload: RecommendationRequestPayload = {
            favoriteTitles: favorites.map((m) => m.title),
            preferredGenres: Array.from(
                new Set(
                    favorites
                        .map((m) => m.genre || m.category || '')
                        .filter(Boolean)
                )
            ),
            availableCatalog: catalog
                .filter((m) => !favorites.some((fav) => fav.id === m.id))
                .map((m) => ({
                    id: m.id,
                    title: m.title,
                    genre: m.genre || m.category || 'General',
                    mpaa_rating: m.mpaa_rating,
                    synopsis: m.synopsis?.slice(0, 180) || ''
                }))
        };
        try {
            const response = await fetch('http://localhost:3000/api/recommendations', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(sanitizedPayload)
            });

            if (response.ok) {
                const data = await response.json();
                if (Array.isArray(data.recommendations) && data.recommendations.length > 0) {
                    return data.recommendations;
                }
            }
        } catch {

        }
        return this.computeLocalFallback(favorites, catalog);

    },

    computeLocalFallback(
        favorites: CatalogMovie[],
        catalog: CatalogMovie[]
    ): RecommendedMovie[] {
        const candidates = catalog.filter(
            (m) => !favorites.some((fav) => fav.id === m.id)
        );

        if (candidates.length === 0) return [];

        const favKeywords = new Set(
            favorites
                .flatMap((f) => `${f.title} ${f.genre || ''} ${f.synopsis || ''}`.toLowerCase().split(/\W+/))
                .filter((w) => w.length > 4)
        );

        const scored = candidates.map((movie) => {
            const words = `${movie.title} ${movie.genre || ''} ${movie.synopsis || ''}`
                .toLowerCase()
                .split(/\W+/);
            const overlap = words.filter((w) => favKeywords.has(w)).length;
            const sameRating = favorites.some((f) => f.mpaa_rating === movie.mpaa_rating) ? 1 : 0;
            const score = Math.min(98, 72 + overlap * 4 + sameRating * 5);

            const anchorTitle = favorites[0]?.title || 'your favorites';
            return {
                movieId: movie.id,
                title: movie.title,
                matchScore: score,
                reason: `Matches themes and audience tone similar to "${anchorTitle}" (${movie.mpaa_rating}).`
            };
        });

        return scored
            .sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0))
            .slice(0, 3);
    }
};