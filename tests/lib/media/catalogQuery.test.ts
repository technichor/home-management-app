import { describe, it, expect } from "vitest";
import { catalogHref, catalogOrderBy, catalogWhere, parseCatalogQuery } from "@/lib/media/catalogQuery";
import { criticLabel, runtimeLabel, toMediaCard } from "@/lib/media/items";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");
const defaults = { q: "", decade: null, score: null, tier: null, owned: null, where: null, format: null, sort: "mine", view: "grid", page: 1 };
const who = { userId: "u1", householdId: "h1" };

describe("parseCatalogQuery", () => {
  it("defaults everything", () => {
    expect(parseCatalogQuery({}, movies)).toEqual(defaults);
  });
  it("reads known values from the address", () => {
    expect(parseCatalogQuery({ q: "  heat ", decade: "1990", score: "80", sort: "score", view: "table", page: "3" }, movies)).toEqual({
      ...defaults, q: "heat", decade: 1990, score: 80, sort: "score", view: "table", page: 3,
    });
    expect(parseCatalogQuery({ tier: "NEW", owned: "upgrades", where: "APPLE_TV", format: "UHD_BLURAY", sort: "rank" }, movies)).toMatchObject({
      tier: "NEW", owned: "upgrades", where: "APPLE_TV", format: "UHD_BLURAY", sort: "rank",
    });
    expect(parseCatalogQuery({ where: "disc" }, movies).where).toBe("disc");
    expect(parseCatalogQuery({ where: "digital" }, movies).where).toBe("digital");
    expect(parseCatalogQuery({ q: ["a", "b"], sort: "title" }, movies)).toMatchObject({ q: "a", sort: "title" });
  });
  it("ignores anything it doesn't know", () => {
    expect(parseCatalogQuery({ decade: "1995", score: "75", sort: "random", view: "list", page: "-2", tier: "MEH", owned: "maybe", where: "VHS", format: "LASERDISC" }, movies)).toEqual(defaults);
    expect(parseCatalogQuery({ page: "2.5" }, movies).page).toBe(1);
    expect(parseCatalogQuery({ q: "x".repeat(200) }, movies).q).toHaveLength(100);
  });
});

describe("catalogHref", () => {
  const q = parseCatalogQuery({}, movies);
  it("leaves out defaults", () => {
    expect(catalogHref("/media/movies/catalog", q)).toBe("/media/movies/catalog");
  });
  it("writes the tier and ownership filters", () => {
    expect(catalogHref("/c", { ...q, tier: "LOVE", owned: "yes", where: "disc", format: "BLURAY" })).toBe("/c?tier=LOVE&owned=yes&where=disc&format=BLURAY");
  });

  it("writes what differs, and a change goes back to page 1 unless it says otherwise", () => {
    const current = { ...q, q: "heat", decade: 1990, score: 70, sort: "score" as const, view: "table" as const, page: 4 };
    expect(catalogHref("/c", current)).toBe("/c?q=heat&decade=1990&score=70&sort=score&view=table");
    expect(catalogHref("/c", current, { page: 4 })).toBe("/c?q=heat&decade=1990&score=70&sort=score&view=table&page=4");
    expect(catalogHref("/c", current, { decade: null, q: "" })).toBe("/c?score=70&sort=score&view=table");
    expect(catalogHref("/c", current, { sort: "mine", q: "", decade: null, score: null, view: "grid" })).toBe("/c");
    expect(catalogHref("/c", q, { sort: "rank" })).toBe("/c?sort=rank");
  });
});

describe("catalogWhere", () => {
  it("shows the category's active items, with the search and filters", () => {
    expect(catalogWhere(movies, parseCatalogQuery({}, movies), who)).toEqual({ type: "MOVIE", retiredAt: null });
    expect(catalogWhere(movies, parseCatalogQuery({ q: "heat", decade: "1990", score: "90" }, movies), who)).toEqual({
      type: "MOVIE",
      retiredAt: null,
      title: { contains: "heat", mode: "insensitive" },
      year: { gte: 1990, lte: 1999 },
      referenceScore: { gte: 90 },
    });
  });

  it("my tier is the viewer's own ranking; not sorted yet means no tier from them", () => {
    const mine = { ranking: { userId: "u1", mediaType: "MOVIE" } };
    expect(catalogWhere(movies, parseCatalogQuery({ tier: "LIKE" }, movies), who).AND).toEqual([{ rankingEntries: { some: { ...mine, tier: "LIKE" } } }]);
    expect(catalogWhere(movies, parseCatalogQuery({ tier: "NOT_FOR_ME" }, movies), who).AND).toEqual([{ rankingEntries: { some: { ...mine, tier: "NOT_FOR_ME" } } }]);
    expect(catalogWhere(movies, parseCatalogQuery({ tier: "NOT_SEEN" }, movies), who).AND).toEqual([{ rankingEntries: { some: { ...mine, tier: "NOT_SEEN" } } }]);
    expect(catalogWhere(movies, parseCatalogQuery({ tier: "NEW" }, movies), who).AND).toEqual([{ rankingEntries: { none: { ...mine, tier: { not: "UNSORTED" } } } }]);
  });

  it("ownership is the viewer's household's", () => {
    expect(catalogWhere(movies, parseCatalogQuery({ owned: "yes" }, movies), who).AND).toEqual([{ ownerships: { some: { householdId: "h1", status: "OWNED" } } }]);
  });
});

describe("catalogOrderBy", () => {
  it("sorts by catalog rank, critic score or title", () => {
    expect(catalogOrderBy("rank")).toEqual([{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }]);
    expect(catalogOrderBy("score")[0]).toEqual({ referenceScore: { sort: "desc", nulls: "last" } });
    expect(catalogOrderBy("title")).toEqual([{ title: "asc" }, { year: "asc" }]);
  });
});

describe("cards", () => {
  it("label the best critic score there is", () => {
    const none = { rtCriticScore: null, metascore: null, imdbRating: null };
    expect(criticLabel({ ...none, rtCriticScore: 88, metascore: 70 })).toBe("RT 88%");
    expect(criticLabel({ ...none, metascore: 70, imdbRating: 8 })).toBe("Metascore 70");
    expect(criticLabel({ ...none, imdbRating: 8 })).toBe("IMDb 8.0");
    expect(criticLabel(none)).toBeNull();
  });
  it("show runtimes in hours and minutes", () => {
    expect(runtimeLabel(142)).toBe("2h 22m");
    expect(runtimeLabel(120)).toBe("2h 0m");
    expect(runtimeLabel(45)).toBe("45m");
  });
  it("carry only the card fields", () => {
    const card = { id: "m1", title: "Heat", year: 1995, posterPath: null, runtimeMin: 170, genres: [], tmdbId: 949, imdbId: "tt0113277", catalogRank: 1, referenceScore: 88, rtCriticScore: 88, metascore: null, imdbRating: null };
    expect(toMediaCard(card)).toEqual(card);
  });
});
