import { describe, it, expect } from "vitest";
import { LIBRARY_COLUMNS, libraryFileName, libraryToCSV, RANKING_COLUMNS, rankingFileName, rankingToCSV } from "@/lib/media/csv";

describe("the ranking export (format 1)", () => {
  it("has the spec's columns, exactly and in order", () => {
    expect(RANKING_COLUMNS).toEqual(["rank", "tmdb_id", "imdb_id", "title", "year", "tier", "rating", "comparisons", "household_status", "owned_on", "best_format", "rt_critic_score"]);
  });

  it("writes owned and not-owned rows as the spec's example shows", () => {
    const csv = rankingToCSV([
      { rank: 1, tmdbId: 949, imdbId: "tt0113277", title: "Heat", year: 1995, tier: "LOVE", rating: 1612.44, comparisons: 14, owned: { ownedOn: ["DISC", "MOVIES_ANYWHERE"], bestFormat: "BLURAY" }, rtCriticScore: 88 },
      { rank: 2, tmdbId: 1, imdbId: null, title: "Say \"Hi\", World", year: null, tier: "OKAY", rating: 1500, comparisons: 0, owned: null, rtCriticScore: null },
    ]);
    expect(csv.split("\r\n")).toEqual([
      "rank,tmdb_id,imdb_id,title,year,tier,rating,comparisons,household_status,owned_on,best_format,rt_critic_score",
      "1,949,tt0113277,Heat,1995,LOVE,1612.4,14,OWNED,DISC;MOVIES_ANYWHERE,BLURAY,88",
      '2,1,,"Say ""Hi"", World",,OKAY,1500.0,0,NOT_OWNED,,,',
    ]);
  });

  it("leaves tier, rating and comparisons blank where there are none (a list's item the owner hasn't ranked)", () => {
    const csv = rankingToCSV([{ rank: 1, tmdbId: 5, imdbId: null, title: "X", year: 2000, tier: "NOT_SEEN", rating: null, comparisons: null, owned: { ownedOn: ["APPLE_TV"], bestFormat: null }, rtCriticScore: null }]);
    expect(csv.split("\r\n")[1]).toBe("1,5,,X,2000,,,,OWNED,APPLE_TV,,");
  });

  it("an empty ranking is just the header", () => {
    expect(rankingToCSV([])).toBe(RANKING_COLUMNS.join(","));
  });

  it("names the file after the category and the date", () => {
    expect(rankingFileName("domata-movies", "2026-11-25")).toBe("domata-movies-ranking-2026-11-25.csv");
    expect(rankingFileName("domata-movies", "2026-11-25", 100)).toBe("domata-movies-top-100-2026-11-25.csv");
  });
});

import { OWNERSHIP_COLUMNS, ownershipToCSV, parseOwnershipCSV } from "@/lib/media/csv";
import { mediaTypeDef } from "@/lib/media/types";

const rules = { mediaType: "MOVIE", platforms: mediaTypeDef("MOVIE").platforms, discFormats: mediaTypeDef("MOVIE").discFormats };
const file = (...rows: string[]) => [OWNERSHIP_COLUMNS.join(","), ...rows].join("\n");

describe("the ownership file (format 2)", () => {
  it("has the spec's columns", () => {
    expect(OWNERSHIP_COLUMNS).toEqual(["media_type", "tmdb_id", "imdb_id", "title", "year", "status", "owned_on", "best_format"]);
  });

  it("reads the spec's example rows, in any case, with a byte-order mark and extra columns", () => {
    const text = "﻿media_type,TMDB_ID,imdb_id,title,year,status,owned_on,best_format,notes\nMOVIE,949,tt0113277,Heat,1995,OWNED,DISC;MOVIES_ANYWHERE,UHD_BLURAY,x\n,,tt0109830,Forrest Gump,1994,owned,apple_tv,,";
    expect(parseOwnershipCSV(text, rules)).toEqual({
      rows: [
        { row: 2, tmdbId: 949, imdbId: "tt0113277", title: "Heat", year: "1995", status: "OWNED", ownedOn: ["DISC", "MOVIES_ANYWHERE"], bestFormat: "UHD_BLURAY" },
        { row: 3, tmdbId: null, imdbId: "tt0109830", title: "Forrest Gump", year: "1994", status: "OWNED", ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" },
      ],
      errors: [],
      fileError: null,
    });
  });

  it("works out formats: a disc's format may be blank; digital only is DIGITAL; owned nowhere has none; NOT_OWNED has none", () => {
    const { rows } = parseOwnershipCSV(file("MOVIE,1,,A,,OWNED,DISC,", "MOVIE,2,,B,,OWNED,PRIME_VIDEO,DIGITAL", "MOVIE,3,,C,,OWNED,,", "MOVIE,4,,D,,NOT_OWNED,,"), rules);
    expect(rows.map((r) => [r.ownedOn, r.bestFormat])).toEqual([[["DISC"], null], [["PRIME_VIDEO"], "DIGITAL"], [[], null], [[], null]]);
  });

  it("rejects a file without a status column, or without either id column", () => {
    expect(parseOwnershipCSV("tmdb_id,title\n949,Heat", rules).fileError).toBe('The file has no "status" column');
    expect(parseOwnershipCSV("title,status\nHeat,OWNED", rules).fileError).toBe('The file needs a "tmdb_id" or "imdb_id" column');
  });

  it("reports each bad row by row and column, and leaves it out", () => {
    const { rows, errors } = parseOwnershipCSV(
      file(
        "SERIES,1,,A,,OWNED,,",
        "MOVIE,abc,,B,,OWNED,,",
        "MOVIE,,123,C,,OWNED,,",
        "MOVIE,,,D,,OWNED,,",
        "MOVIE,5,,E,,MAYBE,,",
        "MOVIE,6,,F,,NOT_OWNED,DISC,",
        "MOVIE,7,,G,,NOT_OWNED,,DVD",
        "MOVIE,8,,H,,OWNED,BETAMAX,",
        "MOVIE,9,,I,,OWNED,DISC,DIGITAL",
        "MOVIE,10,,J,,OWNED,APPLE_TV,BLURAY",
        "MOVIE,11,,K,,OWNED,,",
        "MOVIE,11,,K again,,OWNED,,",
        ",,tt5,L,,OWNED,,",
        ",,tt5,L again,,OWNED,,"
      ),
      rules
    );
    expect(rows.map((r) => r.title)).toEqual(["K", "L"]);
    expect(errors).toEqual([
      { row: 2, column: "media_type", message: "is SERIES, but this file is being imported into MOVIE" },
      { row: 3, column: "tmdb_id", message: '"abc" isn\'t a TMDB id' },
      { row: 4, column: "imdb_id", message: '"123" isn\'t an IMDb id (like tt0113277)' },
      { row: 5, column: "tmdb_id", message: "needs a tmdb_id or an imdb_id" },
      { row: 6, column: "status", message: 'must be OWNED or NOT_OWNED, not "MAYBE"' },
      { row: 7, column: "owned_on", message: "must be blank when the status is NOT_OWNED" },
      { row: 8, column: "best_format", message: "must be blank when the status is NOT_OWNED" },
      { row: 9, column: "owned_on", message: '"BETAMAX" isn\'t one of DISC, MOVIES_ANYWHERE, FANDANGO_AT_HOME, APPLE_TV, GOOGLE_TV, PRIME_VIDEO, OTHER' },
      { row: 10, column: "best_format", message: "must be the disc's format (UHD_BLURAY, BLURAY, DVD) when owned_on includes DISC" },
      { row: 11, column: "best_format", message: "must be DIGITAL when owned_on has no DISC" },
      { row: 13, column: "tmdb_id", message: "is the same as row 12" },
      { row: 15, column: "imdb_id", message: "is the same as row 14" },
    ]);
  });

  it("a missing cell counts as blank", () => {
    expect(parseOwnershipCSV("tmdb_id,status\n949,OWNED", rules).rows[0]).toMatchObject({ tmdbId: 949, imdbId: null, title: "", ownedOn: [], bestFormat: null });
  });

  it("writes rows back out in the same format", () => {
    const csv = ownershipToCSV([
      { mediaType: "MOVIE", tmdbId: 949, imdbId: "tt0113277", title: "Heat", year: 1995, status: "OWNED", ownedOn: ["DISC", "APPLE_TV"], bestFormat: "BLURAY" },
      { mediaType: "MOVIE", tmdbId: null, imdbId: "tt1", title: "X", year: "", status: "NOT_OWNED", ownedOn: [], bestFormat: null },
    ]);
    expect(csv.split("\r\n")).toEqual([OWNERSHIP_COLUMNS.join(","), "MOVIE,949,tt0113277,Heat,1995,OWNED,DISC;APPLE_TV,BLURAY", "MOVIE,,tt1,X,,NOT_OWNED,,"]);
    expect(parseOwnershipCSV(csv, rules).rows).toHaveLength(2);
  });
});

describe("libraryToCSV (format 3)", () => {
  const row = {
    rank: 1, tmdbId: 949, imdbId: "tt0113277", title: "Heat, the movie", year: 1995, tier: "LOVE" as const, rating: 1612.44, comparisons: 14,
    owned: { ownedOn: ["DISC" as const, "MOVIES_ANYWHERE" as const], bestFormat: "BLURAY" as const }, rtCriticScore: 88,
    wanted: true, onWishList: false, metascore: 76, imdbRating: 8.3, imdbVotes: 750000, boxOffice: 187436818.4, originalLanguage: "en",
    catalogRank: 120, genres: ["Crime", "Drama"], runtimeMin: 170,
  };
  it("starts with format 1's columns, then everything else known", () => {
    expect(LIBRARY_COLUMNS.slice(0, RANKING_COLUMNS.length)).toEqual([...RANKING_COLUMNS]);
    expect(libraryToCSV([row]).split("\r\n")).toEqual([
      LIBRARY_COLUMNS.join(","),
      '1,949,tt0113277,"Heat, the movie",1995,LOVE,1612.4,14,OWNED,DISC;MOVIES_ANYWHERE,BLURAY,88,true,false,76,8.3,750000,187436818,en,120,Crime;Drama,170',
    ]);
  });
  it("leaves blank what isn't known, ranked or owned, and gives any answer as the tier", () => {
    const bare = {
      ...row, rank: null, tmdbId: null, imdbId: null, year: null, tier: "NOT_FOR_ME" as const, rating: null, comparisons: null, owned: null, rtCriticScore: null,
      wanted: false, onWishList: false, metascore: null, imdbRating: null, imdbVotes: null, boxOffice: 0, originalLanguage: null, catalogRank: null, genres: [], runtimeMin: null,
    };
    expect(libraryToCSV([bare, { ...bare, tier: "UNSORTED" as const }, { ...bare, tier: null, boxOffice: null }]).split("\r\n").slice(1)).toEqual([
      ",,,\"Heat, the movie\",,NOT_FOR_ME,,,NOT_OWNED,,,,false,false,,,,,,,,",
      ",,,\"Heat, the movie\",,,,,NOT_OWNED,,,,false,false,,,,,,,,",
      ",,,\"Heat, the movie\",,,,,NOT_OWNED,,,,false,false,,,,,,,,",
    ]);
  });
  it("names the file after the view", () => {
    expect(libraryFileName("domata-movies", "wishlist", "2026-12-23")).toBe("domata-movies-wishlist-2026-12-23.csv");
  });
});
