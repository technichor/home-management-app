import { describe, it, expect } from "vitest";
import { enabledMediaTypes, FORMAT_LABELS, MEDIA_TYPES, mediaTypeBySlug, mediaTypeDef, PLATFORM_LABELS } from "@/lib/media/types";

const none = { rtCriticScore: null, metascore: null, imdbRating: null, tmdbVoteAverage: null };

describe("the media type registry", () => {
  it("has Movies, enabled, at /media/movies", () => {
    expect(enabledMediaTypes().map((t) => t.slug)).toEqual(["movies"]);
    expect(mediaTypeBySlug("movies")?.type).toBe("MOVIE");
    expect(mediaTypeDef("MOVIE").rankingQuestion).toBe("Which do you like more?");
  });

  it("finds no category for an unknown or disabled slug", () => {
    expect(mediaTypeBySlug("tv")).toBeNull();
    expect(mediaTypeBySlug("")).toBeNull();
  });

  it("refuses a type with no registry entry", () => {
    expect(() => mediaTypeDef("ALBUM" as never)).toThrow("No registry entry for media type ALBUM");
  });

  it("movies are owned on the spec's platforms, in the spec's formats, and link to TMDB", () => {
    const movies = mediaTypeDef("MOVIE");
    expect(movies.platforms).toEqual(["DISC", "MOVIES_ANYWHERE", "FANDANGO_AT_HOME", "APPLE_TV", "GOOGLE_TV", "PRIME_VIDEO", "OTHER"]);
    expect(movies.discFormats).toEqual(["UHD_BLURAY", "BLURAY", "DVD"]);
    expect(movies.formats).toEqual(["UHD_BLURAY", "BLURAY", "DVD", "DIGITAL"]);
    expect(movies.sourceUrl(949)).toBe("https://www.themoviedb.org/movie/949");
    expect(movies.fileStem).toBe("domata-movies");
  });

  it("labels every platform and format", () => {
    for (const t of MEDIA_TYPES) {
      for (const p of t.platforms) expect(PLATFORM_LABELS[p]).toBeTruthy();
      for (const f of t.formats) expect(FORMAT_LABELS[f]).toBeTruthy();
    }
    expect(FORMAT_LABELS.UHD_BLURAY).toBe("4K UHD");
  });

  describe("a movie's reference score", () => {
    const score = mediaTypeDef("MOVIE").referenceScore;
    it("is the RT critic score first, then Metascore, then IMDb × 10, then TMDB × 10", () => {
      expect(score({ rtCriticScore: 88, metascore: 76, imdbRating: 8.3, tmdbVoteAverage: 7.9 })).toBe(88);
      expect(score({ ...none, metascore: 76, imdbRating: 8.3, tmdbVoteAverage: 7.9 })).toBe(76);
      expect(score({ ...none, imdbRating: 8.34, tmdbVoteAverage: 7.9 })).toBe(83);
      expect(score({ ...none, tmdbVoteAverage: 7.86 })).toBe(79);
    });
    it("counts a score of zero, and is null with no score at all", () => {
      expect(score({ ...none, rtCriticScore: 0, metascore: 50 })).toBe(0);
      expect(score(none)).toBeNull();
    });
  });
});
