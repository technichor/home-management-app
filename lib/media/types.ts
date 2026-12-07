import type { MediaFormat, MediaPlatform, MediaType } from "@prisma/client";

// The media type registry (docs/domains/media.md): everything that differs between categories of media lives here, so
// pages, imports and exports read the registry instead of naming a type. A new category (TV, music) is a new entry,
// plus its catalog code; a category shows in Media only once it is enabled.

/** The scores a type's starting order can be seeded from (the movie/TV columns of MediaItem). */
export type ScoredItem = {
  rtCriticScore: number | null;
  metascore: number | null;
  imdbRating: number | null;
  tmdbVoteAverage: number | null;
};

export type MediaTypeDef = {
  type: MediaType;
  /** In addresses: /media/<slug>. */
  slug: string;
  /** "Movies", and "movie" / "movies" inside sentences. */
  label: string;
  singular: string;
  plural: string;
  /** A key for components/MediaIcon.tsx (kept out of this file so it has no React in it). */
  icon: "movie";
  enabled: boolean;
  /** Where the catalog comes from, and the id its items are matched by in files. */
  catalogSource: "TMDB_MOVIE";
  /** The IMDb title types (title.basics' titleType) whose votes rank the catalog and whose top list adds to it. */
  imdbTitleTypes: readonly string[];
  /** The platforms it can be owned on, and its formats (the disc formats are the ones a DISC can be). */
  platforms: readonly MediaPlatform[];
  discFormats: readonly MediaFormat[];
  formats: readonly MediaFormat[];
  /** The one question its ranking asks. */
  rankingQuestion: string;
  /** 0–100, used to seed a ranking's starting order; null when the item has no score yet. */
  referenceScore: (item: ScoredItem) => number | null;
  /** Exported file names start with this (`<stem>-ranking-YYYY-MM-DD.csv`). */
  fileStem: string;
  /** Where an item's page is at its source, for the details drawer, and the source's name there. */
  sourceUrl: (externalId: number) => string;
  sourceName: string;
  /** The attribution the sources ask for, shown under every page of the category. */
  credit: string;
};

/** The first available of RT critic score, Metascore, IMDb rating × 10, TMDB average × 10. */
function criticScore(item: ScoredItem): number | null {
  if (item.rtCriticScore !== null) return item.rtCriticScore;
  if (item.metascore !== null) return item.metascore;
  if (item.imdbRating !== null) return Math.round(item.imdbRating * 10);
  if (item.tmdbVoteAverage !== null) return Math.round(item.tmdbVoteAverage * 10);
  return null;
}

export const MEDIA_TYPES: readonly MediaTypeDef[] = [
  {
    type: "MOVIE",
    slug: "movies",
    label: "Movies",
    singular: "movie",
    plural: "movies",
    icon: "movie",
    enabled: true,
    catalogSource: "TMDB_MOVIE",
    imdbTitleTypes: ["movie", "tvMovie"], // IMDb files TV movies (High School Musical, A Charlie Brown Christmas) apart; TMDB lists them as movies
    platforms: ["DISC", "MOVIES_ANYWHERE", "FANDANGO_AT_HOME", "APPLE_TV", "GOOGLE_TV", "PRIME_VIDEO", "OTHER"],
    discFormats: ["UHD_BLURAY", "BLURAY", "DVD"],
    formats: ["UHD_BLURAY", "BLURAY", "DVD", "DIGITAL"],
    rankingQuestion: "Which do you like more?",
    referenceScore: criticScore,
    fileStem: "domata-movies",
    sourceUrl: (id) => `https://www.themoviedb.org/movie/${id}`,
    sourceName: "TMDB",
    credit: "Movie details and posters from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB. Critic scores from OMDb.",
  },
];

/** The categories shown in Media, in order. */
export const enabledMediaTypes = (): MediaTypeDef[] => MEDIA_TYPES.filter((t) => t.enabled);

/** The enabled category at /media/<slug>, or null. */
export const mediaTypeBySlug = (slug: string): MediaTypeDef | null => enabledMediaTypes().find((t) => t.slug === slug) ?? null;

/** The registry entry for a type (every type in the database has one). */
export function mediaTypeDef(type: MediaType): MediaTypeDef {
  const def = MEDIA_TYPES.find((t) => t.type === type);
  if (!def) throw new Error(`No registry entry for media type ${type}`);
  return def;
}

export const PLATFORM_LABELS: Record<MediaPlatform, string> = {
  DISC: "Disc",
  MOVIES_ANYWHERE: "Movies Anywhere",
  FANDANGO_AT_HOME: "Fandango At Home",
  APPLE_TV: "Apple TV",
  GOOGLE_TV: "Google TV",
  PRIME_VIDEO: "Prime Video",
  OTHER: "Other",
};

export const FORMAT_LABELS: Record<MediaFormat, string> = {
  UHD_BLURAY: "4K UHD",
  BLURAY: "Blu-ray",
  DVD: "DVD",
  DIGITAL: "Digital",
};
