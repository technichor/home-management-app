import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { gzipSync } from "node:zlib";
import { boostedVotes, IMDB_MIN_VOTES, readImdbTitles } from "@/lib/media/imdb";
import { CatalogSourceError } from "@/lib/media/tmdb";

const fetchMock = vi.fn();
const gz = (lines: string[]) => new Response(gzipSync(lines.join("\n") + "\n"));

const RATINGS = [
  "tconst\taverageRating\tnumVotes",
  "tt0000001\t7.0\t250000",
  "tt0000002\t6.0\t999",
  "tt0000003\t8.0\t5000",
  "tt0000004\t7.5\t9000",
  "tt0000005\t5.0\t3000",
  "tt0000006\t5.0\t4000",
];
const BASICS = [
  "tconst\ttitleType\tprimaryTitle\toriginalTitle\tisAdult\tstartYear\tendYear\truntimeMinutes\tgenres",
  "tt0000001\tmovie\tOld School\tOld School\t0\t2003\t\\N\t88\tComedy",
  "tt0000002\tmovie\tToo Few Votes\tToo Few Votes\t0\t2001\t\\N\t90\tDrama",
  "tt0000003\ttvSeries\tA Series\tA Series\t0\t2010\t2015\t45\tDrama",
  "tt0000004\tmovie\tNo Year\tNo Year\t0\t\\N\t\\N\t90\tDrama",
  "tt0000005\tmovie\tAdult\tAdult\t1\t2000\t\\N\t90\tAdult",
  "tt0000006\ttvMovie\tTV Movie\tTV Movie\t0\t1999\t\\N\t90\tDrama",
  "tt0000007\tmovie\tNot Rated\tNot Rated\t0\t2020\t\\N\t90\tDrama",
];

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  vi.stubEnv("IMDB_DATASETS", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("boostedVotes", () => {
  it("boosts this year's × 2.5, last year's × 1.5, the year before's × 1.15, and nothing older, undated or future", () => {
    expect(boostedVotes(1000, 2026, 2026)).toBe(2500);
    expect(boostedVotes(1000, 2025, 2026)).toBe(1500);
    expect(boostedVotes(1001, 2024, 2026)).toBe(1151);
    expect(boostedVotes(1000, 2023, 2026)).toBe(1000);
    expect(boostedVotes(1000, null, 2026)).toBe(1000);
    expect(boostedVotes(1000, 2027, 2026)).toBe(1000);
  });
});

describe("readImdbTitles", () => {
  it("reads the titles of the types asked for, not adult, with at least the minimum votes, from IMDb's files", async () => {
    fetchMock.mockImplementation(async (url: string) => gz(url.endsWith("title.ratings.tsv.gz") ? RATINGS : BASICS));
    expect(await readImdbTitles(["movie"])).toEqual([
      { imdbId: "tt0000001", year: 2003, votes: 250_000 },
      { imdbId: "tt0000004", year: null, votes: 9000 },
    ]);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["https://datasets.imdbws.com/title.ratings.tsv.gz", "https://datasets.imdbws.com/title.basics.tsv.gz"]);
    expect(IMDB_MIN_VOTES).toBe(1000);
    expect((await readImdbTitles(["movie", "tvMovie"])).map((t) => t.imdbId)).toEqual(["tt0000001", "tt0000004", "tt0000006"]);
  });

  it("can be pointed at a stand-in", async () => {
    vi.stubEnv("IMDB_DATASETS", "http://localhost:9/imdb");
    fetchMock.mockImplementation(async () => gz([]));
    expect(await readImdbTitles(["movie"])).toEqual([]);
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:9/imdb/title.ratings.tsv.gz");
  });

  it("says what went wrong: no connection, a refusal, or a file that isn't gzipped", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await expect(readImdbTitles(["movie"])).rejects.toThrow(new CatalogSourceError("IMDb's title.ratings.tsv.gz couldn't be downloaded"));
    fetchMock.mockResolvedValueOnce(new Response("nope", { status: 503 }));
    await expect(readImdbTitles(["movie"])).rejects.toThrow("IMDb's title.ratings.tsv.gz couldn't be downloaded (it answered 503)");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(readImdbTitles(["movie"])).rejects.toThrow("couldn't be downloaded (it answered 200)");
    fetchMock.mockResolvedValueOnce(new Response("not gzip"));
    await expect(readImdbTitles(["movie"])).rejects.toThrow("IMDb's title.ratings.tsv.gz couldn't be read");
  });
});
