import { boostedVotes } from "@/lib/media/imdb";

// How likely a household is to have seen a movie, for the catalog's rank (rankCatalog). Chosen in December 2026 against
// 5,485 movies the household had sorted as seen or not seen (docs/domains/media.md, Catalog): IMDb votes alone found 90%
// of the seen ones within the first 3,275; this finds them within about 2,970, and 95% within about 3,500 (from 4,080).
// - IMDb votes (recent releases boosted, see boostedVotes) say how many people still talk about a movie;
// - box office, adjusted for inflation, says how many went to see it, which catches sequels and family films;
// - the two are combined as a geometric mean, so neither swamps the other;
// - films not originally in English rank lower: the household had seen 1% of them and 29% of English-language ones.

/** Inflation a year, to bring old box office up to today's dollars. */
export const INFLATION = 0.03;
/**
 * At most this many years of it: an old film's figure is often a later estimate, and a century of compounding made a
 * 1915 film outrank most of the 1990s. Capped at 30 the test above did as well or a little better (95% by about 3,460).
 */
export const INFLATION_YEARS = 30;
/** A film not originally in English counts this much. */
export const NON_ENGLISH = 0.2;
/** A film with no box office figure counts its votes this much in place of one (so votes × √0.3). */
export const NO_BOX_OFFICE = 0.3;

export type ScoreInput = { imdbVotes: number | null; boxOffice: number | null; originalLanguage: string | null; year: number | null };

/** Higher is more likely seen; null when IMDb has no vote count (those rank after the rest, by TMDB votes). */
export function catalogScore(item: ScoreInput, thisYear: number): number | null {
  if (item.imdbVotes === null) return null;
  const votes = boostedVotes(item.imdbVotes, item.year, thisYear);
  const age = item.year === null ? 0 : Math.max(0, thisYear - item.year);
  const dollars = (item.boxOffice ?? 0) * (1 + INFLATION) ** Math.min(age, INFLATION_YEARS);
  const score = dollars > 0 ? Math.sqrt((votes * dollars) / 1000) : votes * Math.sqrt(NO_BOX_OFFICE);
  return item.originalLanguage && item.originalLanguage !== "en" ? score * NON_ENGLISH : score;
}
