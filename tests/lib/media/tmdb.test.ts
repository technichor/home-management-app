import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CatalogSourceError, posterUrl, releaseYear, tmdbConfigured, tmdbMostVotedMovies, tmdbMovie, tmdbMovieGenres, tmdbMovieIdByImdbId } from "@/lib/media/tmdb";

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  vi.stubEnv("TMDB_READ_TOKEN", "tok");
  vi.stubEnv("TMDB_API", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const calledUrl = () => new URL(String(fetchMock.mock.calls[0][0]));

describe("TMDB", () => {
  it("is set up only with a read token", () => {
    expect(tmdbConfigured()).toBe(true);
    vi.stubEnv("TMDB_READ_TOKEN", "");
    expect(tmdbConfigured()).toBe(false);
  });

  it("asks for the most-voted movies, page by page, with the token; at most 500 pages", async () => {
    vi.stubEnv("TMDB_API", undefined as unknown as string);
    delete process.env.TMDB_API;
    fetchMock.mockResolvedValue(json({ results: [{ id: 949 }], total_pages: 41000 }));
    expect(await tmdbMostVotedMovies(3)).toEqual({ results: [{ id: 949 }], totalPages: 500 });
    const url = calledUrl();
    expect(url.origin + url.pathname).toBe("https://api.themoviedb.org/3/discover/movie");
    expect(url.searchParams.get("sort_by")).toBe("vote_count.desc");
    expect(url.searchParams.get("include_adult")).toBe("false");
    expect(url.searchParams.get("page")).toBe("3");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer tok");
  });

  it("can be pointed at a stand-in", async () => {
    vi.stubEnv("TMDB_API", "http://localhost:9999/3");
    fetchMock.mockResolvedValue(json({ results: [], total_pages: 2 }));
    expect(await tmdbMostVotedMovies(1)).toEqual({ results: [], totalPages: 2 });
    expect(calledUrl().origin).toBe("http://localhost:9999");
  });

  it("copes with an empty answer", async () => {
    fetchMock.mockResolvedValue(json({}, 404));
    expect(await tmdbMostVotedMovies(1)).toEqual({ results: [], totalPages: 0 });
    expect(await tmdbMovieGenres()).toEqual(new Map());
  });

  it("names genres by id", async () => {
    fetchMock.mockResolvedValue(json({ genres: [{ id: 28, name: "Action" }, { id: 80, name: "Crime" }] }));
    expect(await tmdbMovieGenres()).toEqual(new Map([[28, "Action"], [80, "Crime"]]));
    expect(calledUrl().pathname).toBe("/3/genre/movie/list");
  });

  it("gets a movie's details, or null for an id it doesn't know", async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 949, imdb_id: "tt0113277" }));
    expect(await tmdbMovie(949)).toEqual({ id: 949, imdb_id: "tt0113277" });
    expect(calledUrl().pathname).toBe("/3/movie/949");
    fetchMock.mockResolvedValueOnce(json({ status_message: "not found" }, 404));
    expect(await tmdbMovie(1)).toBeNull();
  });

  it("finds a movie's TMDB id by its IMDb id, or null when TMDB has no movie with it", async () => {
    fetchMock.mockResolvedValueOnce(json({ movie_results: [{ id: 949 }], tv_results: [] }));
    expect(await tmdbMovieIdByImdbId("tt0113277")).toBe(949);
    const url = calledUrl();
    expect(url.pathname).toBe("/3/find/tt0113277");
    expect(url.searchParams.get("external_source")).toBe("imdb_id");
    fetchMock.mockResolvedValueOnce(json({ movie_results: [], tv_results: [{ id: 1 }] }));
    expect(await tmdbMovieIdByImdbId("tt1")).toBeNull();
    fetchMock.mockResolvedValueOnce(json({}, 404));
    expect(await tmdbMovieIdByImdbId("tt2")).toBeNull();
  });

  it("says what went wrong: no token, a refused token, an error, or no connection", async () => {
    vi.stubEnv("TMDB_READ_TOKEN", "");
    await expect(tmdbMovie(1)).rejects.toThrow("TMDB isn't set up: TMDB_READ_TOKEN is missing");
    vi.stubEnv("TMDB_READ_TOKEN", "tok");
    fetchMock.mockResolvedValueOnce(json({}, 401));
    await expect(tmdbMovie(1)).rejects.toThrow("TMDB refused the token (check TMDB_READ_TOKEN)");
    fetchMock.mockResolvedValueOnce(json({}, 503));
    await expect(tmdbMovie(1)).rejects.toThrow("TMDB answered 503");
    fetchMock.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const error = await tmdbMovie(1).catch((e) => e);
    expect(error).toBeInstanceOf(CatalogSourceError);
    expect(error.message).toBe("TMDB couldn't be reached");
  });
});

describe("helpers", () => {
  it("builds poster addresses at a size", () => {
    expect(posterUrl("/abc.jpg")).toBe("https://image.tmdb.org/t/p/w342/abc.jpg");
    expect(posterUrl("/abc.jpg", "w185")).toBe("https://image.tmdb.org/t/p/w185/abc.jpg");
  });
  it("reads the year from a release date", () => {
    expect(releaseYear("1995-12-15")).toBe(1995);
    expect(releaseYear("")).toBeNull();
    expect(releaseYear(undefined)).toBeNull();
    expect(releaseYear("soon")).toBeNull();
  });
});
