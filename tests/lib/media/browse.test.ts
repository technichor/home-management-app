import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: {
    mediaItem: { count: vi.fn(), findMany: vi.fn() },
    mediaRankingEntry: { count: vi.fn(), findMany: vi.fn() },
  },
}));

import { prisma } from "@/lib/db";
import { browseAll, browsePage, myPlaces, viewWhere } from "@/lib/media/browse";
import { parseCatalogQuery } from "@/lib/media/catalogQuery";
import { MEDIA_CARD_SELECT } from "@/lib/media/items";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");
const who = { userId: "u1", householdId: "h1" };
const mine = { ranking: { userId: "u1", mediaType: "MOVIE" } };
const active = { tier: { in: ["LOVE", "LIKE", "OKAY"] } };
const base = { type: "MOVIE", retiredAt: null };
const q = (params: Record<string, string> = {}) => parseCatalogQuery(params, movies);
const item = (id: string) => ({ id });
const items = (from: number, n: number) => Array.from({ length: n }, (_, i) => item(`i${from + i}`));

beforeEach(() => vi.resetAllMocks());

describe("viewWhere", () => {
  it("favorites are the person's ranked items; collection what the household owns", () => {
    expect(viewWhere(movies, "favorites", who)).toEqual({ rankingEntries: { some: { ...mine, ...active } } });
    expect(viewWhere(movies, "collection", who)).toEqual({ ownerships: { some: { householdId: "h1", status: "OWNED" } } });
    expect(viewWhere(movies, "all", who)).toBeNull();
  });

  it("the wish list is what the household doesn't own that the person wants, loves or likes", () => {
    expect(viewWhere(movies, "wishlist", who)).toEqual({
      ownerships: { none: { householdId: "h1", status: "OWNED" } },
      OR: [{ wants: { some: { userId: "u1" } } }, { rankingEntries: { some: { ...mine, tier: { in: ["LOVE", "LIKE"] } } } }],
    });
  });
});

describe("browsePage", () => {
  it("sorted another way, pages through the view's matches", async () => {
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(100);
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([item("a")] as any);
    expect(await browsePage(movies, "collection", q({ sort: "title", q: "heat", page: "2" }), who)).toEqual({ total: 100, items: [item("a")] });
    const where = { AND: [{ ...base, title: { contains: "heat", mode: "insensitive" } }, viewWhere(movies, "collection", who)] };
    expect(prisma.mediaItem.count).toHaveBeenCalledWith({ where });
    expect(prisma.mediaItem.findMany).toHaveBeenCalledWith({ where, orderBy: [{ title: "asc" }, { year: "asc" }], skip: 48, take: 48, select: MEDIA_CARD_SELECT });
    expect(prisma.mediaRankingEntry.findMany).not.toHaveBeenCalled();
  });

  it("by my rank, puts the person's ranking first, in its order, then the rest by catalog rank", async () => {
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(60);
    vi.mocked(prisma.mediaRankingEntry.count).mockResolvedValue(10);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue(items(0, 10).map((i) => ({ item: i })) as any);
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue(items(10, 38) as any);
    const page = await browsePage(movies, "all", q(), who);
    expect(page.total).toBe(60);
    expect(page.items.map((i) => i.id)).toEqual(items(0, 48).map((i) => i.id));
    expect(prisma.mediaRankingEntry.count).toHaveBeenCalledWith({ where: { ...mine, ...active, item: base } });
    expect(prisma.mediaRankingEntry.findMany).toHaveBeenCalledWith({
      where: { ...mine, ...active, item: base },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      skip: 0,
      take: 48,
      select: { item: { select: MEDIA_CARD_SELECT } },
    });
    expect(prisma.mediaItem.findMany).toHaveBeenCalledWith({
      where: { AND: [base, { rankingEntries: { none: { ...mine, ...active } } }] },
      orderBy: [{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }],
      skip: 0,
      take: 38,
      select: MEDIA_CARD_SELECT,
    });
  });

  it("a later page past the ranking skips the ranked items it already showed", async () => {
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(200);
    vi.mocked(prisma.mediaRankingEntry.count).mockResolvedValue(10);
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue(items(100, 48) as any);
    const page = await browsePage(movies, "all", q({ page: "3" }), who);
    expect(page.items).toHaveLength(48);
    expect(prisma.mediaRankingEntry.findMany).not.toHaveBeenCalled();
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]).toMatchObject({ skip: 86, take: 48 });
  });

  it("a page wholly within the ranking, or a view that is all ranked, asks for nothing more", async () => {
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(100);
    vi.mocked(prisma.mediaRankingEntry.count).mockResolvedValue(100);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue(items(0, 48).map((i) => ({ item: i })) as any);
    expect((await browsePage(movies, "favorites", q(), who)).items).toHaveLength(48);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue(items(96, 4).map((i) => ({ item: i })) as any);
    expect((await browsePage(movies, "favorites", q({ page: "3" }), who)).items).toHaveLength(4);
    expect(prisma.mediaItem.findMany).not.toHaveBeenCalled();
  });
});

describe("browseAll", () => {
  it("gives every item of the view, whatever the page: the ranking, then the rest", async () => {
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(130);
    vi.mocked(prisma.mediaRankingEntry.count).mockResolvedValue(70);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue(items(0, 70).map((i) => ({ item: i })) as any);
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue(items(70, 60) as any);
    expect(await browseAll(movies, "all", q({ page: "3" }), who)).toHaveLength(130);
    expect(vi.mocked(prisma.mediaRankingEntry.findMany).mock.calls[0][0]).toMatchObject({ skip: 0, take: undefined });
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]).toMatchObject({ skip: 0, take: undefined });
  });

  it("sorted another way, gives them all in that order", async () => {
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(2);
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue(items(0, 2) as any);
    expect(await browseAll(movies, "collection", q({ sort: "score" }), who)).toHaveLength(2);
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]).toMatchObject({ skip: 0, take: undefined });
  });
});

describe("myPlaces", () => {
  it("gives each sorted item's tier, and its rank when ranked", async () => {
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([
      { itemId: "a", tier: "LOVE", position: 0 },
      { itemId: "b", tier: "NOT_SEEN", position: null },
      { itemId: "c", tier: "OKAY", position: null },
    ] as any);
    expect(await myPlaces("u1", movies, ["a", "b", "c", "d"])).toEqual({ a: { tier: "LOVE", rank: 1 }, b: { tier: "NOT_SEEN", rank: null }, c: { tier: "OKAY", rank: null } });
    expect(prisma.mediaRankingEntry.findMany).toHaveBeenCalledWith({
      where: { ...mine, itemId: { in: ["a", "b", "c", "d"] }, tier: { not: "UNSORTED" } },
      select: { itemId: true, tier: true, position: true },
    });
  });

  it("asks nothing for no items", async () => {
    expect(await myPlaces("u1", movies, [])).toEqual({});
    expect(prisma.mediaRankingEntry.findMany).not.toHaveBeenCalled();
  });
});
