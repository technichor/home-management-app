import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: { mediaRankingEntry: { findMany: vi.fn() }, mediaWant: { findMany: vi.fn() }, mediaItem: { findMany: vi.fn() } },
}));
vi.mock("@/lib/media/browse", async (orig) => ({ ...(await orig<typeof import("@/lib/media/browse")>()), browseAll: vi.fn() }));
vi.mock("@/lib/media/ownership", async (orig) => ({ ...(await orig<typeof import("@/lib/media/ownership")>()), householdOwnership: vi.fn() }));

import { prisma } from "@/lib/db";
import { browseAll } from "@/lib/media/browse";
import { householdOwnership } from "@/lib/media/ownership";
import { libraryRows } from "@/lib/media/libraryExport";
import { parseCatalogQuery } from "@/lib/media/catalogQuery";
import type { MediaCard } from "@/lib/media/items";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");
const who = { userId: "u1", householdId: "h1" };
const q = parseCatalogQuery({}, movies);
const card = (id: string, over: Partial<MediaCard> = {}): MediaCard => ({
  id, title: id, year: 2000, posterPath: null, runtimeMin: 100, genres: ["Drama"], tmdbId: 1, imdbId: "tt1",
  catalogRank: 5, referenceScore: 80, rtCriticScore: 80, metascore: 70, imdbRating: 7.5, ...over,
});

beforeEach(() => vi.resetAllMocks());

describe("libraryRows", () => {
  it("joins the view's items, in order, with my tier, rank, rating, want mark, the household's ownership and the item's figures", async () => {
    vi.mocked(browseAll).mockResolvedValue([card("fav"), card("liked"), card("skip"), card("want"), card("new")]);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([
      { itemId: "fav", tier: "LOVE", position: 0, rating: 1700, comparisonCount: 9 },
      { itemId: "liked", tier: "LIKE", position: 1, rating: 1600, comparisonCount: 3 },
      { itemId: "skip", tier: "NOT_FOR_ME", position: null, rating: 1500, comparisonCount: 0 },
      { itemId: "want", tier: "NOT_SEEN", position: null, rating: 1500, comparisonCount: 0 },
    ] as any);
    vi.mocked(prisma.mediaWant.findMany).mockResolvedValue([{ itemId: "want" }, { itemId: "fav" }] as any);
    vi.mocked(householdOwnership).mockResolvedValue(new Map([["fav", { ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL", source: "MANUAL", updatedBy: null, updatedAt: "" }]]));
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([{ id: "fav", imdbVotes: 900, boxOffice: 1e6, originalLanguage: "en" }] as any);

    const rows = await libraryRows(movies, "all", q, who);
    expect(browseAll).toHaveBeenCalledWith(movies, "all", q, who);
    expect(rows.map((r) => [r.title, r.rank, r.tier, r.rating, r.comparisons, r.wanted, r.onWishList, r.owned?.ownedOn ?? null])).toEqual([
      ["fav", 1, "LOVE", 1700, 9, true, false, ["APPLE_TV"]],
      ["liked", 2, "LIKE", 1600, 3, false, true, null],
      ["skip", null, "NOT_FOR_ME", null, null, false, false, null],
      ["want", null, "NOT_SEEN", null, null, true, true, null],
      ["new", null, null, null, null, false, false, null],
    ]);
    expect(rows[0]).toMatchObject({ tmdbId: 1, imdbId: "tt1", year: 2000, rtCriticScore: 80, metascore: 70, imdbRating: 7.5, imdbVotes: 900, boxOffice: 1e6, originalLanguage: "en", catalogRank: 5, genres: ["Drama"], runtimeMin: 100 });
    expect(rows[1]).toMatchObject({ imdbVotes: null, boxOffice: null, originalLanguage: null });
    const ids = ["fav", "liked", "skip", "want", "new"];
    expect(prisma.mediaRankingEntry.findMany).toHaveBeenCalledWith({
      where: { ranking: { userId: "u1", mediaType: "MOVIE" }, itemId: { in: ids } },
      select: { itemId: true, tier: true, position: true, rating: true, comparisonCount: true },
    });
    expect(prisma.mediaWant.findMany).toHaveBeenCalledWith({ where: { userId: "u1", itemId: { in: ids } }, select: { itemId: true } });
    expect(householdOwnership).toHaveBeenCalledWith("h1", ids);
  });

  it("an empty view asks nothing more", async () => {
    vi.mocked(browseAll).mockResolvedValue([]);
    expect(await libraryRows(movies, "favorites", q, who)).toEqual([]);
    expect(prisma.mediaRankingEntry.findMany).not.toHaveBeenCalled();
  });
});
