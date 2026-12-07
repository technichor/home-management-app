import type { MediaTypeDef } from "@/lib/media/types";
import { releaseYear, tmdbConfigured, tmdbMostVotedMovies, tmdbMovie, tmdbMovieGenres, tmdbMovieIdByImdbId, type TmdbListedMovie, type TmdbMovie } from "@/lib/media/tmdb";

// Where each media type's catalog comes from (the registry's catalogSource), in one shape the catalog jobs
// (lib/media/catalog.ts) use without knowing the source. Movies come from TMDB; TV would add a TMDB TV source here.

/** An item as the source lists it, already in MediaItem's terms. */
export type SourceItem = {
  externalId: number;
  title: string;
  year: number | null;
  posterPath: string | null;
  genres: string[];
  tmdbVoteCount: number;
  tmdbVoteAverage: number;
  /** ISO 639-1 ("en"), or null when the source doesn't say. */
  originalLanguage: string | null;
};

/** An item's details: the listing plus what only its own page has (box office in US dollars, 0 when unknown). */
export type SourceDetails = SourceItem & { imdbId: string | null; runtimeMin: number | null; boxOffice: number };

export type CatalogSource = {
  /** Its name, for messages ("TMDB"). */
  name: string;
  configured: () => boolean;
  pageSize: number;
  /** One page of the source's most popular items, most popular first. */
  listPage: (page: number) => Promise<{ items: SourceItem[]; totalPages: number }>;
  details: (externalId: number) => Promise<SourceDetails | null>;
  /** The source's id for an IMDb id, or null if it has nothing of this type with it. */
  idForImdbId: (imdbId: string) => Promise<number | null>;
};

const fromListed = (m: TmdbListedMovie, genres: Map<number, string>): SourceItem => ({
  externalId: m.id,
  title: m.title,
  year: releaseYear(m.release_date),
  posterPath: m.poster_path,
  genres: m.genre_ids.flatMap((id) => genres.get(id) ?? []),
  tmdbVoteCount: m.vote_count,
  tmdbVoteAverage: m.vote_average,
  originalLanguage: m.original_language || null,
});

const fromDetails = (m: TmdbMovie): SourceDetails => ({
  externalId: m.id,
  title: m.title,
  year: releaseYear(m.release_date),
  posterPath: m.poster_path,
  genres: m.genres.map((g) => g.name),
  tmdbVoteCount: m.vote_count,
  tmdbVoteAverage: m.vote_average,
  imdbId: m.imdb_id || null,
  runtimeMin: m.runtime || null,
  originalLanguage: m.original_language || null,
  boxOffice: m.revenue || 0,
});

const tmdbMovies: CatalogSource = {
  name: "TMDB",
  configured: tmdbConfigured,
  pageSize: 20,
  listPage: async (page) => {
    const [genres, { results, totalPages }] = await Promise.all([tmdbMovieGenres(), tmdbMostVotedMovies(page)]);
    return { items: results.map((m) => fromListed(m, genres)), totalPages };
  },
  details: async (id) => {
    const movie = await tmdbMovie(id);
    return movie && fromDetails(movie);
  },
  idForImdbId: tmdbMovieIdByImdbId,
};

const SOURCES: Record<MediaTypeDef["catalogSource"], CatalogSource> = { TMDB_MOVIE: tmdbMovies };

export const catalogSource = (def: MediaTypeDef): CatalogSource => SOURCES[def.catalogSource];
