import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/media/tmdb", async (orig) => ({
  ...(await orig<typeof import("@/lib/media/tmdb")>()),
  tmdbConfigured: vi.fn(() => true),
  tmdbMovieGenres: vi.fn(
    async () =>
      new Map([
        [28, "Action"],
        [80, "Crime"],
      ]),
  ),
  tmdbMostVotedMovies: vi.fn(async () => ({
    results: [
      {
        id: 949,
        title: "Heat",
        release_date: "1995-12-15",
        poster_path: "/heat.jpg",
        vote_count: 7000,
        vote_average: 7.9,
        genre_ids: [28, 80, 99],
        original_language: "en",
      },
      {
        id: 5,
        title: "No Language",
        poster_path: null,
        vote_count: 1,
        vote_average: 5,
        genre_ids: [],
      },
    ],
    totalPages: 500,
  })),
  tmdbMovie: vi.fn(),
  tmdbMovieIdByImdbId: vi.fn(async (id: string) =>
    id === "tt0113277" ? 949 : null,
  ),
}));

import { tmdbMovie } from "@/lib/media/tmdb";
import { catalogSource } from "@/lib/media/catalogSources";
import { mediaTypeDef } from "@/lib/media/types";

const movies = catalogSource(mediaTypeDef("MOVIE"));

describe("the movie catalog source", () => {
  it("is TMDB, 20 a page", () => {
    expect(movies.name).toBe("TMDB");
    expect(movies.pageSize).toBe(20);
    expect(movies.configured()).toBe(true);
  });

  it("lists a page in the catalog's terms, naming genres (an unknown genre id is left out; no language is null)", async () => {
    expect(await movies.listPage(1)).toEqual({
      items: [
        {
          externalId: 949,
          title: "Heat",
          year: 1995,
          posterPath: "/heat.jpg",
          genres: ["Action", "Crime"],
          tmdbVoteCount: 7000,
          tmdbVoteAverage: 7.9,
          originalLanguage: "en",
        },
        {
          externalId: 5,
          title: "No Language",
          year: null,
          posterPath: null,
          genres: [],
          tmdbVoteCount: 1,
          tmdbVoteAverage: 5,
          originalLanguage: null,
        },
      ],
      totalPages: 500,
    });
  });

  it("gets details, with the IMDb id, runtime, box office and language (blank ones become null), or null for an unknown id", async () => {
    vi.mocked(tmdbMovie).mockResolvedValueOnce({
      id: 949,
      title: "Heat",
      release_date: "1995-12-15",
      poster_path: null,
      vote_count: 7000,
      vote_average: 7.9,
      genres: [{ id: 80, name: "Crime" }],
      imdb_id: "tt0113277",
      runtime: 170,
      revenue: 187436818,
      original_language: "en",
    });
    expect(await movies.details(949)).toEqual({
      externalId: 949,
      title: "Heat",
      year: 1995,
      posterPath: null,
      genres: ["Crime"],
      tmdbVoteCount: 7000,
      tmdbVoteAverage: 7.9,
      imdbId: "tt0113277",
      runtimeMin: 170,
      boxOffice: 187436818,
      originalLanguage: "en",
    });
    vi.mocked(tmdbMovie).mockResolvedValueOnce({
      id: 2,
      title: "X",
      poster_path: null,
      vote_count: 0,
      vote_average: 0,
      genres: [],
      imdb_id: "",
      runtime: 0,
    });
    expect(await movies.details(2)).toMatchObject({
      imdbId: null,
      runtimeMin: null,
      year: null,
      boxOffice: 0,
      originalLanguage: null,
    });
    vi.mocked(tmdbMovie).mockResolvedValueOnce(null);
    expect(await movies.details(3)).toBeNull();
  });

  it("finds an item's id by its IMDb id", async () => {
    expect(await movies.idForImdbId("tt0113277")).toBe(949);
    expect(await movies.idForImdbId("tt1")).toBeNull();
  });
});
