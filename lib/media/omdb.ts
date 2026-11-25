import { CatalogSourceError } from "@/lib/media/tmdb";

// OMDb, the source of critic scores (Rotten Tomatoes, Metascore, IMDb rating), looked up by IMDb id. Its free key allows
// 1,000 requests a day, so the backfill stops when OMDb says the day's limit is reached and resumes the next day.
// OMDB_API_KEY is the key; OMDB_API points the browser tests at a stand-in.

const omdbBase = () => process.env.OMDB_API || "https://www.omdbapi.com/";

export const omdbConfigured = () => Boolean(process.env.OMDB_API_KEY);

export type CriticScores = { rtCriticScore: number | null; metascore: number | null; imdbRating: number | null };

/** "88%" → 88, "76" → 76, "8.3" → 8.3; "N/A", blank or anything else → null. */
export function parseScore(value: string | undefined): number | null {
  if (!value || value === "N/A") return null;
  const n = Number(value.replace(/%$/, "").replace(/\/.*$/, ""));
  return Number.isFinite(n) ? n : null;
}

type OmdbBody = {
  Response: "True" | "False";
  Error?: string;
  Ratings?: { Source: string; Value: string }[];
  Metascore?: string;
  imdbRating?: string;
};

/**
 * The critic scores OMDb has for an IMDb id (all null for a movie it doesn't know), or "LIMIT" once the day's requests
 * are used up.
 */
export async function omdbScores(imdbId: string): Promise<CriticScores | "LIMIT"> {
  const key = process.env.OMDB_API_KEY;
  if (!key) throw new CatalogSourceError("OMDb isn't set up: OMDB_API_KEY is missing");
  const url = new URL(omdbBase());
  url.searchParams.set("apikey", key);
  url.searchParams.set("i", imdbId);
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch {
    throw new CatalogSourceError("OMDb couldn't be reached");
  }
  // OMDb answers a used-up or wrong key with 401 and a message in the body.
  const body = (await res.json().catch(() => null)) as OmdbBody | null;
  if (!body) throw new CatalogSourceError(`OMDb answered ${res.status}`);
  if (body.Response === "False") {
    if (/limit/i.test(body.Error ?? "")) return "LIMIT";
    if (/api key/i.test(body.Error ?? "")) throw new CatalogSourceError("OMDb refused the key (check OMDB_API_KEY)");
    return { rtCriticScore: null, metascore: null, imdbRating: null };
  }
  const rt = body.Ratings?.find((r) => r.Source === "Rotten Tomatoes")?.Value;
  return { rtCriticScore: parseScore(rt), metascore: parseScore(body.Metascore), imdbRating: parseScore(body.imdbRating) };
}
