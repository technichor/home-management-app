import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: {
    mediaRankingEntry: { findMany: vi.fn() },
    mediaItem: { findMany: vi.fn() },
    listItem: { findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn(), createMany: vi.fn() },
    list: { create: vi.fn(), findMany: vi.fn() },
  },
}));
vi.mock("@/lib/media/rankingViews", () => ({ rankedItems: vi.fn() }));

import { prisma } from "@/lib/db";
import { rankedItems } from "@/lib/media/rankingViews";
import {
  addToMediaList,
  createMediaList,
  importIntoMediaList,
  listItemText,
  listsForItem,
  mediaListRows,
  orderedListItems,
  parseMediaListCSV,
  saveTopAsList,
} from "@/lib/media/lists";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");
const me = { id: "u1", householdId: "h1", role: "MEMBER" };
const ranking = { id: "l1", ownerUserId: "owner", mediaType: "MOVIE" as const, mediaOrder: "RANKING" as const };
const own = { ...ranking, mediaOrder: "LIST" as const };
const li = (id: string, mediaItemId: string | null, position: number) => ({ id, mediaItemId, position });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(prisma.listItem.count).mockResolvedValue(0);
  vi.mocked(prisma.listItem.aggregate).mockResolvedValue({ _max: { position: null } } as any);
  vi.mocked(prisma.listItem.findMany).mockResolvedValue([]);
  vi.mocked(prisma.list.create).mockImplementation((async ({ data }: any) => ({ id: "new", ...data })) as any);
});

describe("listItemText", () => {
  it("is the title, with the year when known", () => {
    expect(listItemText({ title: "Heat", year: 1995 })).toBe("Heat (1995)");
    expect(listItemText({ title: "Heat", year: null })).toBe("Heat");
  });
});

describe("orderedListItems", () => {
  const items = [li("a", "m1", 0), li("b", "m2", 1), li("c", "m3", 2), li("d", null, 3)];

  it("its own order is by position", async () => {
    expect((await orderedListItems(own, [items[2], items[0], items[1]])).map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(prisma.mediaRankingEntry.findMany).not.toHaveBeenCalled();
  });

  it("following the ranking: the owner's ranked items in rank order, then the rest as added", async () => {
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([{ itemId: "m3", position: 0 }, { itemId: "m1", position: 5 }] as any);
    expect((await orderedListItems(ranking, items)).map((i) => i.id)).toEqual(["c", "a", "b", "d"]);
    expect(vi.mocked(prisma.mediaRankingEntry.findMany).mock.calls[0][0]!.where).toEqual({
      ranking: { userId: "owner", mediaType: "MOVIE" },
      tier: { in: ["LOVE", "LIKE", "OKAY"] },
      itemId: { in: ["m1", "m2", "m3"] },
    });
  });

  it("a list with no owner (or no type) keeps its own order", async () => {
    expect((await orderedListItems({ ...ranking, ownerUserId: null }, items)).map((i) => i.id)).toEqual(["a", "b", "c", "d"]);
    expect((await orderedListItems({ ...ranking, mediaType: null }, items)).map((i) => i.id)).toEqual(["a", "b", "c", "d"]);
    expect(prisma.mediaRankingEntry.findMany).not.toHaveBeenCalled();
  });
});

describe("mediaListRows", () => {
  it("cards in the list's order, with the viewer's household's ownership", async () => {
    const card = { id: "m1", title: "Heat", year: 1995, posterPath: null, runtimeMin: null, genres: [], tmdbId: 949, imdbId: "tt1", catalogRank: 1, referenceScore: 88, rtCriticScore: 88, metascore: null, imdbRating: null };
    vi.mocked(prisma.listItem.findMany).mockResolvedValue([
      { id: "i2", mediaItemId: "m2", position: 1, rating: 1500, comparisonCount: 0, mediaItem: { ...card, id: "m2", ownerships: [] } },
      { id: "i1", mediaItemId: "m1", position: 0, rating: 1516, comparisonCount: 1, mediaItem: { ...card, ownerships: [{ ownedOn: ["DISC"], bestFormat: "DVD" }] } },
    ] as any);
    expect(await mediaListRows(own, "h1")).toEqual([
      { listItemId: "i1", item: card, owned: { ownedOn: ["DISC"], bestFormat: "DVD" }, rating: 1516, comparisonCount: 1 },
      { listItemId: "i2", item: { ...card, id: "m2" }, owned: null, rating: 1500, comparisonCount: 0 },
    ]);
    const arg = vi.mocked(prisma.listItem.findMany).mock.calls[0][0]!;
    expect(arg.where).toEqual({ listId: "l1", mediaItemId: { not: null } });
    expect((arg.select as any).mediaItem.select.ownerships).toEqual({ where: { householdId: "h1", status: "OWNED" }, select: { ownedOn: true, bestFormat: true } });
  });
});

describe("addToMediaList", () => {
  beforeEach(() => {
    const catalog = [
      { id: "m1", title: "Heat", year: 1995 },
      { id: "m2", title: "Alien", year: null },
    ];
    vi.mocked(prisma.mediaItem.findMany).mockImplementation((async ({ where }: any) => catalog.filter((c) => where.id.in.includes(c.id))) as any);
  });

  it("appends catalog items of the list's type with their titles, skipping those already on it", async () => {
    vi.mocked(prisma.listItem.findMany).mockResolvedValue([{ mediaItemId: "m2" }] as any);
    vi.mocked(prisma.listItem.aggregate).mockResolvedValue({ _max: { position: 6 } } as any);
    expect(await addToMediaList("l1", movies, ["m1", "m2", "m1"])).toEqual({ added: 1, skipped: 1 });
    expect(prisma.mediaItem.findMany).toHaveBeenCalledWith({ where: { id: { in: ["m1", "m2"] }, type: "MOVIE" }, select: { id: true, title: true, year: true } });
    expect(prisma.listItem.createMany).toHaveBeenCalledWith({ data: [{ listId: "l1", mediaItemId: "m1", text: "Heat (1995)", position: 7 }] });
  });

  it("an empty list starts at position 0", async () => {
    await addToMediaList("l1", movies, ["m2"]);
    expect(prisma.listItem.createMany).toHaveBeenCalledWith({ data: [{ listId: "l1", mediaItemId: "m2", text: "Alien", position: 0 }] });
  });

  it("refuses anything that isn't a catalog item of the type (free text, another type), and a full list", async () => {
    await expect(addToMediaList("l1", movies, ["m1", "not-a-movie"])).rejects.toThrow("Only movies from the catalog can go on this list");
    vi.mocked(prisma.listItem.count).mockResolvedValue(1000);
    await expect(addToMediaList("l1", movies, ["m1"])).rejects.toThrow("A list can hold at most 1,000 movies");
    expect(prisma.listItem.createMany).not.toHaveBeenCalled();
  });
});

describe("createMediaList", () => {
  it("makes the person's own list of the type, personal, following their ranking", async () => {
    await createMediaList(me, movies, "  Movie night ");
    expect(prisma.list.create).toHaveBeenCalledWith({
      data: { householdId: "h1", ownerUserId: "u1", name: "Movie night", kind: "MEDIA", mediaType: "MOVIE", mediaOrder: "RANKING", sharedWithHousehold: false, tags: [] },
    });
  });
  it("needs a name of a sensible length", async () => {
    await expect(createMediaList(me, movies, "  ")).rejects.toThrow("Give the list a name");
    await expect(createMediaList(me, movies, "x".repeat(121))).rejects.toThrow("at most 120 characters");
  });
});

describe("saveTopAsList", () => {
  it("snapshots the person's top N in their order, as a list with its own order", async () => {
    vi.mocked(rankedItems).mockResolvedValue([{ id: "m1" }, { id: "m2" }, { id: "m3" }] as any);
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([{ id: "m1", title: "A", year: null }, { id: "m2", title: "B", year: null }] as any);
    const list = await saveTopAsList(me, movies, 2, "My top 2");
    expect(rankedItems).toHaveBeenCalledWith("u1", "h1", movies);
    expect(list).toMatchObject({ id: "new", mediaOrder: "LIST", name: "My top 2" });
    expect((vi.mocked(prisma.listItem.createMany).mock.calls[0][0] as any).data).toEqual([
      { listId: "new", mediaItemId: "m1", text: "A", position: 0 },
      { listId: "new", mediaItemId: "m2", text: "B", position: 1 },
    ]);
  });
  it("refuses a nonsense N, and an empty ranking", async () => {
    await expect(saveTopAsList(me, movies, 0, "x")).rejects.toThrow("Choose how many, from 1 to 1,000");
    await expect(saveTopAsList(me, movies, 2.5, "x")).rejects.toThrow("Choose how many");
    vi.mocked(rankedItems).mockResolvedValue([]);
    await expect(saveTopAsList(me, movies, 10, "x")).rejects.toThrow("Your ranking is empty: sort some movies first");
    expect(prisma.list.create).not.toHaveBeenCalled();
  });
});

describe("listsForItem", () => {
  it("the person's media lists of the type that they can change, and whether the item is on each", async () => {
    vi.mocked(prisma.list.findMany).mockResolvedValue([
      { id: "l1", name: "Mine", householdId: "h1", kind: "MEDIA", ownerUserId: "u1", sharedWithHousehold: false, shares: [], items: [{ id: "i1" }] },
      { id: "l2", name: "Viewing only", householdId: "h2", kind: "MEDIA", ownerUserId: "u9", sharedWithHousehold: false, shares: [{ userId: "u1", canEdit: false }], items: [] },
      { id: "l3", name: "Household's", householdId: "h1", kind: "MEDIA", ownerUserId: "u2", sharedWithHousehold: true, shares: [], items: [] },
    ] as any);
    expect(await listsForItem(me, movies, "m1")).toEqual([
      { id: "l1", name: "Mine", has: true },
      { id: "l3", name: "Household's", has: false },
    ]);
    const arg = vi.mocked(prisma.list.findMany).mock.calls[0][0]!;
    expect(arg.where).toMatchObject({ kind: "MEDIA", mediaType: "MOVIE", archivedAt: null });
    expect((arg.include as any).items).toEqual({ where: { mediaItemId: "m1" }, select: { id: true } });
  });
});

describe("parseMediaListCSV", () => {
  it("reads tmdb_id per row (title and year are for people), reporting rows that aren't ids", () => {
    expect(parseMediaListCSV("﻿TMDB_ID,title,year\n949,Heat,1995\nabc,Bad,\n,Blank,\n13,Gump,1994")).toEqual({
      tmdbIds: [949, 13],
      errors: [
        { row: 3, column: "tmdb_id", message: '"abc" isn\'t a TMDB id' },
        { row: 4, column: "tmdb_id", message: "is required" },
      ],
      fileError: null,
    });
  });
  it("rejects a file without a tmdb_id column", () => {
    expect(parseMediaListCSV("title\nHeat").fileError).toBe('The file needs a "tmdb_id" column');
  });
  it("a row without the cell counts as blank", () => {
    expect(parseMediaListCSV("title,tmdb_id\nHeat").errors).toEqual([{ row: 2, column: "tmdb_id", message: "is required" }]);
  });
});

describe("importIntoMediaList", () => {
  it("appends the catalog items in the file's order and reports ids not in the catalog", async () => {
    vi.mocked(prisma.mediaItem.findMany)
      .mockResolvedValueOnce([{ id: "m1", tmdbId: 949 }, { id: "m2", tmdbId: 13 }] as any)
      .mockResolvedValueOnce([{ id: "m2", title: "Gump", year: 1994 }, { id: "m1", title: "Heat", year: 1995 }] as any);
    const result = await importIntoMediaList("l1", movies, "tmdb_id\n13\n949\n404\n404\nx");
    expect(result).toEqual({ added: 2, skipped: 0, unknown: [404], errors: [{ row: 6, column: "tmdb_id", message: '"x" isn\'t a TMDB id' }] });
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]).toEqual({ where: { type: "MOVIE", tmdbId: { in: [13, 949, 404, 404] } }, select: { id: true, tmdbId: true } });
    expect((vi.mocked(prisma.listItem.createMany).mock.calls[0][0] as any).data.map((d: any) => d.mediaItemId)).toEqual(["m2", "m1"]);
  });
  it("refuses a file without the column", async () => {
    await expect(importIntoMediaList("l1", movies, "title\nx")).rejects.toThrow('The file needs a "tmdb_id" column');
  });
});
