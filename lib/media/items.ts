import type { MediaItem } from "@prisma/client";

// What the client is sent about a catalog item: only the fields its cards, rows and details drawer show.

export type MediaCard = {
  id: string;
  title: string;
  year: number | null;
  posterPath: string | null;
  runtimeMin: number | null;
  genres: string[];
  tmdbId: number | null;
  imdbId: string | null;
  catalogRank: number | null;
  referenceScore: number | null;
  rtCriticScore: number | null;
  metascore: number | null;
  imdbRating: number | null;
};

export const MEDIA_CARD_SELECT = {
  id: true,
  title: true,
  year: true,
  posterPath: true,
  runtimeMin: true,
  genres: true,
  tmdbId: true,
  imdbId: true,
  catalogRank: true,
  referenceScore: true,
  rtCriticScore: true,
  metascore: true,
  imdbRating: true,
} as const;

export const toMediaCard = (item: Pick<MediaItem, keyof typeof MEDIA_CARD_SELECT>): MediaCard => ({ ...item });

/** The headline critic score for a card: Rotten Tomatoes first, then Metascore, then IMDb; null with none. */
export function criticLabel(card: Pick<MediaCard, "rtCriticScore" | "metascore" | "imdbRating">): string | null {
  if (card.rtCriticScore !== null) return `RT ${card.rtCriticScore}%`;
  if (card.metascore !== null) return `Metascore ${card.metascore}`;
  if (card.imdbRating !== null) return `IMDb ${card.imdbRating.toFixed(1)}`;
  return null;
}

/** 142 → "2h 22m"; under an hour → "45m". */
export function runtimeLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}
