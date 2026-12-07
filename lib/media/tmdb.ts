// TMDB (The Movie Database), the source of the movie catalog: its most-voted movies, their details and posters. It is
// free for non-commercial use with attribution (docs/domains/media.md, Catalog). Only superusers' catalog jobs call it.
// TMDB_READ_TOKEN is the account's "API Read Access Token"; TMDB_API points the browser tests at a stand-in.

const tmdbBase = () => process.env.TMDB_API || "https://api.themoviedb.org/3";

/** Where posters are served from, at a size that suits the catalog grid. */
export const posterUrl = (posterPath: string, width: "w185" | "w342" = "w342") => `https://image.tmdb.org/t/p/${width}${posterPath}`;

export const tmdbConfigured = () => Boolean(process.env.TMDB_READ_TOKEN);

/** TMDB couldn't be reached or refused the request; the message says which, for the admin page. */
export class CatalogSourceError extends Error {}

/** One movie as Discover lists it. */
export type TmdbListedMovie = {
  id: number;
  title: string;
  release_date?: string;
  poster_path: string | null;
  vote_count: number;
  vote_average: number;
  genre_ids: number[];
  original_language?: string;
};

/** One movie's details. */
export type TmdbMovie = {
  id: number;
  title: string;
  release_date?: string;
  poster_path: string | null;
  vote_count: number;
  vote_average: number;
  genres: { id: number; name: string }[];
  imdb_id: string | null;
  runtime: number | null;
  /** Worldwide box office in US dollars; 0 when TMDB has no figure. */
  revenue?: number;
  original_language?: string;
};

/** GET a TMDB path; null when TMDB has no such thing (404). */
async function tmdb<T>(path: string, query: Record<string, string> = {}): Promise<T | null> {
  const token = process.env.TMDB_READ_TOKEN;
  if (!token) throw new CatalogSourceError("TMDB isn't set up: TMDB_READ_TOKEN is missing");
  const url = new URL(`${tmdbBase()}${path}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store" });
  } catch {
    throw new CatalogSourceError("TMDB couldn't be reached");
  }
  if (res.status === 404) return null;
  if (res.status === 401) throw new CatalogSourceError("TMDB refused the token (check TMDB_READ_TOKEN)");
  if (!res.ok) throw new CatalogSourceError(`TMDB answered ${res.status}`);
  return (await res.json()) as T;
}

/** Movie genre names by id. */
export async function tmdbMovieGenres(): Promise<Map<number, string>> {
  const body = await tmdb<{ genres: { id: number; name: string }[] }>("/genre/movie/list", { language: "en-US" });
  return new Map((body?.genres ?? []).map((g) => [g.id, g.name]));
}

/** One page (20 movies) of the most-voted movies; TMDB serves at most 500 pages. */
export async function tmdbMostVotedMovies(page: number): Promise<{ results: TmdbListedMovie[]; totalPages: number }> {
  const body = await tmdb<{ results: TmdbListedMovie[]; total_pages: number }>("/discover/movie", {
    sort_by: "vote_count.desc",
    include_adult: "false",
    include_video: "false",
    language: "en-US",
    page: String(page),
  });
  return { results: body?.results ?? [], totalPages: Math.min(body?.total_pages ?? 0, 500) };
}

/** One movie's details, or null if TMDB has no movie with that id. */
export async function tmdbMovie(id: number): Promise<TmdbMovie | null> {
  return tmdb<TmdbMovie>(`/movie/${id}`, { language: "en-US" });
}

/** The TMDB id of the movie with this IMDb id, or null if TMDB has no movie with it. */
export async function tmdbMovieIdByImdbId(imdbId: string): Promise<number | null> {
  const body = await tmdb<{ movie_results: { id: number }[] }>(`/find/${encodeURIComponent(imdbId)}`, { external_source: "imdb_id" });
  return body?.movie_results[0]?.id ?? null;
}

/** "1995-12-15" → 1995; no date → null. */
export function releaseYear(date: string | undefined): number | null {
  const year = date ? Number(date.slice(0, 4)) : NaN;
  return Number.isInteger(year) && year > 0 ? year : null;
}
