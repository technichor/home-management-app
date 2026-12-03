import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { CatalogSourceError } from "@/lib/media/tmdb";

// IMDb's public data files (https://developer.imdb.com/non-commercial-datasets/, free for personal and non-commercial
// use), refreshed daily: title.ratings has every title's vote count, title.basics its type and year. IMDb's vote count
// is the catalog's measure of how widely a title was seen (TMDB's own count leans young and international), and its
// top list adds titles TMDB's top list misses. IMDB_DATASETS points the browser tests at a stand-in.

const base = () => process.env.IMDB_DATASETS || "https://datasets.imdbws.com";

/** Titles with fewer votes than this are left out: none of them is near the top, and it keeps the read small. */
export const IMDB_MIN_VOTES = 1000;

/**
 * Votes keep coming in for years after a release, so recent titles are boosted to stand beside older ones: this
 * year's × 2.5, last year's × 1.5, the year before's × 1.15. (Chosen against IMDb's data in December 2026: with these,
 * each recent year has about as many titles in the top 3,000 as the years before it, 60 to 85.)
 */
const BOOST = [2.5, 1.5, 1.15];
export function boostedVotes(votes: number, year: number | null, thisYear: number): number {
  const age = year === null ? -1 : thisYear - year;
  return age >= 0 && age < BOOST.length ? Math.round(votes * BOOST[age]) : votes;
}

export type ImdbTitle = { imdbId: string; year: number | null; votes: number };

/** The lines of a gzipped file, as they arrive. */
async function* gzLines(file: string): AsyncGenerator<string> {
  let res: Response;
  try {
    res = await fetch(`${base()}/${file}`, { cache: "no-store" });
  } catch {
    throw new CatalogSourceError(`IMDb's ${file} couldn't be downloaded`);
  }
  if (!res.ok || !res.body) throw new CatalogSourceError(`IMDb's ${file} couldn't be downloaded (it answered ${res.status})`);
  const lines = createInterface({ input: Readable.fromWeb(res.body as import("node:stream/web").ReadableStream).pipe(createGunzip()), crlfDelay: Infinity });
  try {
    for await (const line of lines) yield line;
  } catch {
    throw new CatalogSourceError(`IMDb's ${file} couldn't be read`);
  }
}

/**
 * Every title of these IMDb types (not adult ones) with at least IMDB_MIN_VOTES votes. Reads title.ratings (small) into
 * memory, then streams title.basics (large) past it, keeping only what matches.
 */
export async function readImdbTitles(titleTypes: readonly string[]): Promise<ImdbTitle[]> {
  const votes = new Map<string, number>();
  for await (const line of gzLines("title.ratings.tsv.gz")) {
    const [id, , n] = line.split("\t");
    const v = Number(n);
    if (v >= IMDB_MIN_VOTES) votes.set(id, v);
  }
  const titles: ImdbTitle[] = [];
  for await (const line of gzLines("title.basics.tsv.gz")) {
    const v = votes.get(line.slice(0, line.indexOf("\t")));
    if (v === undefined) continue;
    // tconst, titleType, primaryTitle, originalTitle, isAdult, startYear, ...
    const [imdbId, titleType, , , isAdult, startYear] = line.split("\t");
    if (!titleTypes.includes(titleType) || isAdult === "1") continue;
    const year = Number(startYear);
    titles.push({ imdbId, year: Number.isInteger(year) && year > 0 ? year : null, votes: v });
  }
  return titles;
}
