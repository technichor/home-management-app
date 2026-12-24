import Papa from "papaparse";
import type { MediaFormat, MediaPlatform, MediaTier } from "@prisma/client";

// Media's CSV files (docs/domains/media.md, File formats). Both are UTF-8, comma-separated with standard quoting, and
// have fixed column names: the personal deal tool reads and writes them, so they must match the spec exactly.

/** Format 1, the ranking export (Domata → personal tool); a media list's export uses it too, rank = list position. */
export const RANKING_COLUMNS = ["rank", "tmdb_id", "imdb_id", "title", "year", "tier", "rating", "comparisons", "household_status", "owned_on", "best_format", "rt_critic_score"] as const;

export type RankingRow = {
  rank: number;
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  year: number | null;
  tier: MediaTier | null;
  rating: number | null;
  comparisons: number | null;
  /** The household's ownership, or null when it doesn't own it. */
  owned: { ownedOn: MediaPlatform[]; bestFormat: MediaFormat | null } | null;
  rtCriticScore: number | null;
};

const blank = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));

/** The ranking (or a list) as format 1. Only LOVE / LIKE / OKAY are tiers in the file; a rating has one decimal. */
export function rankingToCSV(rows: RankingRow[]): string {
  const data = rows.map((r) => [
    r.rank,
    blank(r.tmdbId),
    blank(r.imdbId),
    r.title,
    blank(r.year),
    r.tier === "LOVE" || r.tier === "LIKE" || r.tier === "OKAY" ? r.tier : "",
    r.rating === null ? "" : r.rating.toFixed(1),
    blank(r.comparisons),
    r.owned ? "OWNED" : "NOT_OWNED",
    r.owned ? r.owned.ownedOn.join(";") : "",
    r.owned ? blank(r.owned.bestFormat) : "",
    blank(r.rtCriticScore),
  ]);
  return Papa.unparse([[...RANKING_COLUMNS], ...data]);
}

/** "domata-movies-ranking-2026-11-25.csv", or "domata-movies-top-100-…" for a Top N export. */
export const rankingFileName = (stem: string, date: string, top?: number) => `${stem}-${top ? `top-${top}` : "ranking"}-${date}.csv`;

/**
 * Format 3, the library export (Domata → personal tool): what a view shows, with everything known about each item. It
 * starts with format 1's columns, so a reader of format 1 reads it too; `rank`, `rating` and `comparisons` are blank for
 * an item that isn't ranked, and `tier` is any answer given (blank if not sorted yet).
 */
export const LIBRARY_COLUMNS = [
  ...RANKING_COLUMNS,
  "wanted",
  "on_wish_list",
  "metascore",
  "imdb_rating",
  "imdb_votes",
  "box_office_usd",
  "original_language",
  "popularity_rank",
  "genres",
  "runtime_min",
] as const;

export type LibraryRow = Omit<RankingRow, "rank"> & {
  rank: number | null;
  wanted: boolean;
  onWishList: boolean;
  metascore: number | null;
  imdbRating: number | null;
  imdbVotes: number | null;
  boxOffice: number | null;
  originalLanguage: string | null;
  catalogRank: number | null;
  genres: string[];
  runtimeMin: number | null;
};

export function libraryToCSV(rows: LibraryRow[]): string {
  const data = rows.map((r) => [
    blank(r.rank),
    blank(r.tmdbId),
    blank(r.imdbId),
    r.title,
    blank(r.year),
    r.tier === null || r.tier === "UNSORTED" ? "" : r.tier,
    r.rating === null ? "" : r.rating.toFixed(1),
    blank(r.comparisons),
    r.owned ? "OWNED" : "NOT_OWNED",
    r.owned ? r.owned.ownedOn.join(";") : "",
    r.owned ? blank(r.owned.bestFormat) : "",
    blank(r.rtCriticScore),
    String(r.wanted),
    String(r.onWishList),
    blank(r.metascore),
    r.imdbRating === null ? "" : r.imdbRating.toFixed(1),
    blank(r.imdbVotes),
    r.boxOffice ? String(Math.round(r.boxOffice)) : "",
    blank(r.originalLanguage),
    blank(r.catalogRank),
    r.genres.join(";"),
    blank(r.runtimeMin),
  ]);
  return Papa.unparse([[...LIBRARY_COLUMNS], ...data]);
}

/** "domata-movies-favorites-2026-12-23.csv" (the view's address name). */
export const libraryFileName = (stem: string, view: string, date: string) => `${stem}-${view}-${date}.csv`;

/** Format 2, household ownership (personal tool → Domata, and Domata's own export). */
export const OWNERSHIP_COLUMNS = ["media_type", "tmdb_id", "imdb_id", "title", "year", "status", "owned_on", "best_format"] as const;

export type OwnershipFileRow = {
  /** The row's number in the spreadsheet (the header is row 1). */
  row: number;
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  year: string;
  status: "OWNED" | "NOT_OWNED";
  ownedOn: MediaPlatform[];
  bestFormat: MediaFormat | null;
};

export type RowError = { row: number; column: string; message: string };

type ParseRules = { mediaType: string; platforms: readonly MediaPlatform[]; discFormats: readonly MediaFormat[] };

/**
 * Read an ownership file for one category. A missing required column rejects the whole file; a bad row is reported
 * by row and column and left out. Extra columns are ignored, and `title` and `year` are never used to match.
 */
export function parseOwnershipCSV(text: string, rules: ParseRules): { rows: OwnershipFileRow[]; errors: RowError[]; fileError: string | null } {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim().toLowerCase(),
  });
  // With a header row, Papa always lists the fields.
  const fields = parsed.meta.fields as string[];
  if (!fields.includes("status")) return { rows: [], errors: [], fileError: 'The file has no "status" column' };
  if (!fields.includes("tmdb_id") && !fields.includes("imdb_id")) return { rows: [], errors: [], fileError: 'The file needs a "tmdb_id" or "imdb_id" column' };

  const rows: OwnershipFileRow[] = [];
  const errors: RowError[] = [];
  const seen = new Map<string, number>();
  parsed.data.forEach((raw, i) => {
    const row = i + 2;
    const get = (c: string) => (raw[c] ?? "").trim();
    const fail = (column: string, message: string) => errors.push({ row, column, message });

    const mediaType = get("media_type").toUpperCase() || "MOVIE";
    if (mediaType !== rules.mediaType) return fail("media_type", `is ${mediaType}, but this file is being imported into ${rules.mediaType}`);

    const tmdbText = get("tmdb_id");
    const tmdbId = tmdbText ? Number(tmdbText) : null;
    if (tmdbText && (!Number.isInteger(tmdbId) || (tmdbId as number) <= 0)) return fail("tmdb_id", `"${tmdbText}" isn't a TMDB id`);
    const imdbId = get("imdb_id") || null;
    if (imdbId && !/^tt\d+$/.test(imdbId)) return fail("imdb_id", `"${imdbId}" isn't an IMDb id (like tt0113277)`);
    if (tmdbId === null && imdbId === null) return fail("tmdb_id", "needs a tmdb_id or an imdb_id");

    const key = tmdbId !== null ? `tmdb:${tmdbId}` : `imdb:${imdbId}`;
    if (seen.has(key)) return fail(tmdbId !== null ? "tmdb_id" : "imdb_id", `is the same as row ${seen.get(key)}`);

    const status = get("status").toUpperCase();
    if (status !== "OWNED" && status !== "NOT_OWNED") return fail("status", `must be OWNED or NOT_OWNED, not "${get("status")}"`);

    const where = get("owned_on")
      .split(";")
      .map((p) => p.trim().toUpperCase())
      .filter(Boolean);
    const format = get("best_format").toUpperCase();
    if (status === "NOT_OWNED") {
      if (where.length) return fail("owned_on", "must be blank when the status is NOT_OWNED");
      if (format) return fail("best_format", "must be blank when the status is NOT_OWNED");
    }
    const unknown = where.find((p) => !(rules.platforms as readonly string[]).includes(p));
    if (unknown) return fail("owned_on", `"${unknown}" isn't one of ${rules.platforms.join(", ")}`);
    const ownedOn = rules.platforms.filter((p) => where.includes(p));

    let bestFormat: MediaFormat | null = null;
    if (status === "OWNED") {
      if (ownedOn.includes("DISC")) {
        if (format && !(rules.discFormats as readonly string[]).includes(format)) return fail("best_format", `must be the disc's format (${rules.discFormats.join(", ")}) when owned_on includes DISC`);
        bestFormat = (format || null) as MediaFormat | null;
      } else {
        if (format && format !== "DIGITAL") return fail("best_format", "must be DIGITAL when owned_on has no DISC");
        bestFormat = ownedOn.length ? "DIGITAL" : null;
      }
    }

    seen.set(key, row);
    rows.push({ row, tmdbId, imdbId, title: get("title"), year: get("year"), status, ownedOn, bestFormat });
  });
  return { rows, errors, fileError: null };
}

export type OwnershipExportRow = { mediaType: string; tmdbId: number | null; imdbId: string | null; title: string; year: number | string | null; status: string; ownedOn: MediaPlatform[]; bestFormat: MediaFormat | null };

/** Rows as format 2 (the household's export, and the "not in the catalog" download). */
export function ownershipToCSV(rows: OwnershipExportRow[]): string {
  const data = rows.map((r) => [r.mediaType, blank(r.tmdbId), blank(r.imdbId), r.title, blank(r.year), r.status, r.ownedOn.join(";"), blank(r.bestFormat)]);
  return Papa.unparse([[...OWNERSHIP_COLUMNS], ...data]);
}
