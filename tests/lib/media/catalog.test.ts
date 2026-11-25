import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: {
    mediaCatalogState: { upsert: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    mediaItem: {
      count: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
      upsert: vi.fn(),
    },
  },
}));
const source = vi.hoisted(() => ({
  name: "TMDB",
  configured: vi.fn(() => true),
  pageSize: 20,
  listPage: vi.fn(),
  details: vi.fn(),
}));
vi.mock("@/lib/media/catalogSources", () => ({ catalogSource: () => source }));
vi.mock("@/lib/media/omdb", () => ({ omdbConfigured: vi.fn(() => true), omdbScores: vi.fn() }));

import { prisma } from "@/lib/db";
import { omdbConfigured, omdbScores } from "@/lib/media/omdb";
import {
  addCatalogItem,
  backfillRatingsBatch,
  cancelSeed,
  catalogStatus,
  findCatalogItems,
  mapLimit,
  RATINGS_PER_BATCH,
  resetRatings,
  SEED_PAGES_PER_BATCH,
  seedCatalogBatch,
  setItemRetired,
  setTargetSize,
} from "@/lib/media/catalog";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");
const now = new Date("2026-11-25T12:00:00Z");
const started = new Date("2026-11-25T11:00:00Z");
const state = (over: object = {}) => ({ type: "MOVIE", targetSize: 3000, nextPage: null, runStartedAt: null, lastRunFinishedAt: null, ...over });
const listed = (id: number, over: object = {}) => ({ externalId: id, title: `Movie ${id}`, year: 2000, posterPath: `/${id}.jpg`, genres: ["Drama"], tmdbVoteCount: 1000 - id, tmdbVoteAverage: 7.5, ...over });
const page = (ids: number[], totalPages = 500) => ({ items: ids.map((id) => listed(id)), totalPages });
const noScores = { rtCriticScore: null, metascore: null, imdbRating: null, tmdbVoteAverage: null };

beforeEach(() => {
  vi.resetAllMocks();
  source.configured.mockReturnValue(true);
  vi.mocked(omdbConfigured).mockReturnValue(true);
  vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state() as any);
  vi.mocked(prisma.mediaCatalogState.update).mockImplementation((async ({ data }: any) => state({ nextPage: 1, runStartedAt: started, ...data })) as any);
  vi.mocked(prisma.mediaItem.findUnique).mockResolvedValue(null);
  vi.mocked(prisma.mediaItem.create).mockImplementation((async ({ data }: any) => ({ id: `item-${data.tmdbId}`, detailsFetchedAt: null, ...data })) as any);
  vi.mocked(prisma.mediaItem.updateMany).mockResolvedValue({ count: 0 });
  vi.mocked(prisma.mediaItem.deleteMany).mockResolvedValue({ count: 0 });
  source.details.mockImplementation(async (id: number) => ({ ...listed(id), imdbId: `tt${id}`, runtimeMin: 100 + id }));
});

describe("mapLimit", () => {
  it("runs every item, never more than the limit at once, and keeps the order", async () => {
    let running = 0;
    let most = 0;
    const out = await mapLimit([5, 1, 3, 2, 4], 2, async (n) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, n));
      running--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 30, 20, 40]);
    expect(most).toBe(2);
    expect(await mapLimit([], 3, async () => 1)).toEqual([]);
  });
});

describe("catalogStatus", () => {
  it("counts the category's catalog and says where a running seed is", async () => {
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ targetSize: 3000, nextPage: 31 }) as any);
    vi.mocked(prisma.mediaItem.count).mockResolvedValueOnce(600).mockResolvedValueOnce(2).mockResolvedValueOnce(400).mockResolvedValueOnce(190).mockResolvedValueOnce(10);
    expect(await catalogStatus(movies)).toEqual({
      configured: { source: true, ratings: true },
      sourceName: "TMDB",
      targetSize: 3000,
      active: 600,
      retired: 2,
      seed: { nextPage: 31, lastPage: 150 },
      lastSeedFinishedAt: null,
      ratings: { fetched: 400, pending: 190, noImdbId: 10 },
    });
    expect(prisma.mediaCatalogState.upsert).toHaveBeenCalledWith({ where: { type: "MOVIE" }, create: { type: "MOVIE" }, update: {} });
    expect(vi.mocked(prisma.mediaItem.count).mock.calls.map((c) => c[0]!.where)).toEqual([
      { type: "MOVIE", retiredAt: null },
      { type: "MOVIE", retiredAt: { not: null } },
      { type: "MOVIE", ratingsFetchedAt: { not: null } },
      { type: "MOVIE", ratingsFetchedAt: null, imdbId: { not: null } },
      { type: "MOVIE", imdbId: null },
    ]);
  });

  it("has no seed progress when none is running", async () => {
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(0);
    expect((await catalogStatus(movies)).seed).toBeNull();
  });
});

describe("setTargetSize", () => {
  it("saves a whole number in range", async () => {
    await setTargetSize(movies, 3500);
    expect(prisma.mediaCatalogState.upsert).toHaveBeenCalledWith({ where: { type: "MOVIE" }, create: { type: "MOVIE", targetSize: 3500 }, update: { targetSize: 3500 } });
  });
  it.each([0, 19, 10_001, 3000.5, NaN])("refuses %s", async (n) => {
    await expect(setTargetSize(movies, n)).rejects.toThrow("The catalog size must be a whole number from 20 to 10,000");
  });
});

describe("seedCatalogBatch", () => {
  it("refuses while the source isn't set up", async () => {
    source.configured.mockReturnValue(false);
    await expect(seedCatalogBatch(movies, now)).rejects.toThrow("TMDB isn't set up yet");
  });

  it("starts a run, takes the next pages, adds new items with their rank and details, and saves where it got to", async () => {
    source.listPage.mockImplementation(async (p: number) => page([p * 100 + 1, p * 100 + 2]));
    const r = await seedCatalogBatch(movies, now);
    expect(prisma.mediaCatalogState.update).toHaveBeenNthCalledWith(1, { where: { type: "MOVIE" }, data: { nextPage: 1, runStartedAt: now } });
    expect(source.listPage.mock.calls.map((c) => c[0])).toEqual([1, 2, 3, 4, 5]);
    expect(r).toEqual({ added: 10, refreshed: 0, done: false, removed: 0, retired: 0, nextPage: 1 + SEED_PAGES_PER_BATCH, lastPage: 150 });
    expect(vi.mocked(prisma.mediaItem.create).mock.calls[0][0].data).toEqual({
      type: "MOVIE", tmdbId: 101, title: "Movie 101", year: 2000, posterPath: "/101.jpg", genres: ["Drama"], tmdbVoteCount: 899, tmdbVoteAverage: 7.5,
      catalogRank: 1, lastSeededAt: now, referenceScore: 75,
    });
    // Page 2's first item is rank 21.
    expect(vi.mocked(prisma.mediaItem.create).mock.calls[2][0].data).toMatchObject({ tmdbId: 201, catalogRank: 21 });
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({ where: { id: "item-101" }, data: { imdbId: "tt101", runtimeMin: 201, detailsFetchedAt: now } });
    expect(prisma.mediaCatalogState.update).toHaveBeenLastCalledWith({ where: { type: "MOVIE" }, data: { nextPage: 6 } });
  });

  it("refreshes items it already has, keeping their scores in the reference score, and only fetches missing details", async () => {
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ nextPage: 7, runStartedAt: started }) as any);
    source.listPage.mockResolvedValueOnce(page([1, 2])).mockResolvedValue(page([]));
    vi.mocked(prisma.mediaItem.findUnique)
      .mockResolvedValueOnce({ id: "a", rtCriticScore: 91, metascore: null, imdbRating: null, tmdbVoteAverage: 7, detailsFetchedAt: now } as any)
      .mockResolvedValueOnce({ id: "b", ...noScores, detailsFetchedAt: null } as any);
    await seedCatalogBatch(movies, now);
    expect(prisma.mediaCatalogState.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ runStartedAt: now }) }));
    expect(source.listPage.mock.calls[0][0]).toBe(7);
    expect(vi.mocked(prisma.mediaItem.update).mock.calls[0][0]).toEqual({
      where: { id: "a" },
      data: { title: "Movie 1", year: 2000, posterPath: "/1.jpg", genres: ["Drama"], tmdbVoteCount: 999, tmdbVoteAverage: 7.5, catalogRank: 121, lastSeededAt: now, referenceScore: 91 },
    });
    expect(source.details).toHaveBeenCalledTimes(1);
    expect(source.details).toHaveBeenCalledWith(2);
  });

  it("an item the source has no details for is marked as fetched, with nothing", async () => {
    source.listPage.mockResolvedValue(page([1], 1));
    source.details.mockResolvedValue(null);
    await seedCatalogBatch(movies, now);
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({ where: { id: "item-1" }, data: { imdbId: null, runtimeMin: null, detailsFetchedAt: now } });
  });

  it("stops at the target size, then finishes the run: retires what's referenced and removes the rest it didn't find", async () => {
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ targetSize: 30, nextPage: 2, runStartedAt: started }) as any);
    source.listPage.mockResolvedValue(page(Array.from({ length: 20 }, (_, i) => 500 + i)));
    vi.mocked(prisma.mediaItem.updateMany).mockResolvedValue({ count: 2 });
    vi.mocked(prisma.mediaItem.deleteMany).mockResolvedValue({ count: 5 });
    const r = await seedCatalogBatch(movies, now);
    // Page 2 holds ranks 21-40; only 21-30 fit.
    expect(prisma.mediaItem.create).toHaveBeenCalledTimes(10);
    expect(source.listPage).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ added: 10, refreshed: 0, done: true, removed: 5, retired: 2, nextPage: null, lastPage: 2 });
    const stale = { type: "MOVIE", addedManually: false, OR: [{ lastSeededAt: null }, { lastSeededAt: { lt: started } }] };
    expect(prisma.mediaItem.updateMany).toHaveBeenCalledWith({
      where: { AND: [stale, { OR: [{ rankingEntries: { some: {} } }, { ownerships: { some: {} } }, { listItems: { some: {} } }] }, { retiredAt: null }] },
      data: { retiredAt: now },
    });
    expect(prisma.mediaItem.deleteMany).toHaveBeenCalledWith({ where: { AND: [stale, { rankingEntries: { none: {} }, ownerships: { none: {} }, listItems: { none: {} } }] } });
    expect(prisma.mediaCatalogState.update).toHaveBeenLastCalledWith({ where: { type: "MOVIE" }, data: { nextPage: null, runStartedAt: null, lastRunFinishedAt: now } });
  });

  it("ends early when the source has fewer pages than the target needs", async () => {
    source.listPage.mockImplementation(async (p: number) => page([p], 3));
    const r = await seedCatalogBatch(movies, now);
    expect(source.listPage).toHaveBeenCalledTimes(3);
    expect(r.done).toBe(true);
    expect(r.lastPage).toBe(3);
  });

  it("a run that has lost its start time finishes against this batch's time", async () => {
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ nextPage: 1, runStartedAt: null }) as any);
    source.listPage.mockResolvedValue(page([], 0));
    await seedCatalogBatch(movies, now);
    expect(vi.mocked(prisma.mediaItem.deleteMany).mock.calls[0][0]!.where).toEqual({
      AND: [{ type: "MOVIE", addedManually: false, OR: [{ lastSeededAt: null }, { lastSeededAt: { lt: now } }] }, expect.anything()],
    });
  });
});

describe("cancelSeed", () => {
  it("stops the running seed without removing anything", async () => {
    await cancelSeed(movies);
    expect(prisma.mediaCatalogState.updateMany).toHaveBeenCalledWith({ where: { type: "MOVIE" }, data: { nextPage: null, runStartedAt: null } });
    expect(prisma.mediaItem.deleteMany).not.toHaveBeenCalled();
  });
});

describe("backfillRatingsBatch", () => {
  const item = (id: string, over: object = {}) => ({ id, imdbId: `tt-${id}`, ...noScores, tmdbVoteAverage: 6.1, ...over });

  it("refuses while OMDb isn't set up", async () => {
    vi.mocked(omdbConfigured).mockReturnValue(false);
    await expect(backfillRatingsBatch(movies, now)).rejects.toThrow("OMDb isn't set up yet");
  });

  it("fetches the next items' scores, most popular first, and keeps the reference score in step", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([item("a"), item("b")] as any);
    vi.mocked(omdbScores).mockResolvedValueOnce({ rtCriticScore: 88, metascore: 76, imdbRating: 8.3 }).mockResolvedValueOnce({ rtCriticScore: null, metascore: null, imdbRating: null });
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(12);
    expect(await backfillRatingsBatch(movies, now)).toEqual({ fetched: 2, limitReached: false, remaining: 12 });
    const where = { type: "MOVIE", ratingsFetchedAt: null, imdbId: { not: null } };
    expect(prisma.mediaItem.findMany).toHaveBeenCalledWith({ where, orderBy: [{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }], take: RATINGS_PER_BATCH });
    expect(omdbScores).toHaveBeenCalledWith("tt-a");
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: { rtCriticScore: 88, metascore: 76, imdbRating: 8.3, ratingsFetchedAt: now, referenceScore: 88 },
    });
    // No critic scores: TMDB's average stands in.
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({
      where: { id: "b" },
      data: { rtCriticScore: null, metascore: null, imdbRating: null, ratingsFetchedAt: now, referenceScore: 61 },
    });
    expect(prisma.mediaItem.count).toHaveBeenCalledWith({ where });
  });

  it("stops at OMDb's daily limit, saving nothing for the item that hit it", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue(Array.from({ length: 8 }, (_, i) => item(`i${i}`)) as any);
    vi.mocked(omdbScores).mockResolvedValueOnce({ rtCriticScore: 50, metascore: null, imdbRating: null }).mockResolvedValue("LIMIT");
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(7);
    const r = await backfillRatingsBatch(movies, now);
    expect(r.limitReached).toBe(true);
    expect(r.fetched).toBe(1);
    expect(prisma.mediaItem.update).toHaveBeenCalledTimes(1);
    // Items still waiting once the limit was seen aren't asked about.
    expect(vi.mocked(omdbScores).mock.calls.length).toBeLessThan(8);
  });
});

describe("resetRatings", () => {
  it("has every item's scores fetched again", async () => {
    await resetRatings(movies);
    expect(prisma.mediaItem.updateMany).toHaveBeenCalledWith({ where: { type: "MOVIE" }, data: { ratingsFetchedAt: null } });
  });
});

describe("addCatalogItem", () => {
  it("adds a movie by its TMDB id, kept even outside the top list", async () => {
    vi.mocked(prisma.mediaItem.upsert).mockResolvedValue({ id: "new", title: "Movie 949" } as any);
    expect(await addCatalogItem(movies, 949, now)).toEqual({ item: { id: "new", title: "Movie 949" }, existed: false });
    const fields = {
      title: "Movie 949", year: 2000, posterPath: "/949.jpg", genres: ["Drama"], tmdbVoteCount: 51, tmdbVoteAverage: 7.5,
      imdbId: "tt949", runtimeMin: 1049, detailsFetchedAt: now, addedManually: true, retiredAt: null,
    };
    expect(prisma.mediaItem.upsert).toHaveBeenCalledWith({
      where: { type_tmdbId: { type: "MOVIE", tmdbId: 949 } },
      create: { type: "MOVIE", tmdbId: 949, ...fields, referenceScore: 75 },
      update: { ...fields, referenceScore: 75 },
    });
  });

  it("brings back one already there, keeping its critic scores", async () => {
    vi.mocked(prisma.mediaItem.findUnique).mockResolvedValue({ id: "old", rtCriticScore: 95, metascore: null, imdbRating: null, tmdbVoteAverage: 7 } as any);
    vi.mocked(prisma.mediaItem.upsert).mockResolvedValue({ id: "old" } as any);
    expect((await addCatalogItem(movies, 949, now)).existed).toBe(true);
    expect(vi.mocked(prisma.mediaItem.upsert).mock.calls[0][0].update).toMatchObject({ referenceScore: 95, retiredAt: null, addedManually: true });
  });

  it("refuses an unknown id, a bad id, or no source", async () => {
    source.details.mockResolvedValue(null);
    await expect(addCatalogItem(movies, 1, now)).rejects.toThrow("TMDB has no movie with id 1");
    await expect(addCatalogItem(movies, 0, now)).rejects.toThrow("Enter a TMDB id (a whole number)");
    await expect(addCatalogItem(movies, 1.5, now)).rejects.toThrow("Enter a TMDB id (a whole number)");
    source.configured.mockReturnValue(false);
    await expect(addCatalogItem(movies, 949, now)).rejects.toThrow("TMDB isn't set up yet");
    expect(prisma.mediaItem.upsert).not.toHaveBeenCalled();
  });
});

describe("setItemRetired", () => {
  it("retires and restores an item of the category", async () => {
    vi.mocked(prisma.mediaItem.findFirst).mockResolvedValue({ id: "m1" } as any);
    await setItemRetired(movies, "m1", true, now);
    expect(prisma.mediaItem.findFirst).toHaveBeenCalledWith({ where: { id: "m1", type: "MOVIE" } });
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({ where: { id: "m1" }, data: { retiredAt: now } });
    await setItemRetired(movies, "m1", false);
    expect(prisma.mediaItem.update).toHaveBeenLastCalledWith({ where: { id: "m1" }, data: { retiredAt: null } });
  });
  it("refuses an item that isn't in the category's catalog", async () => {
    vi.mocked(prisma.mediaItem.findFirst).mockResolvedValue(null);
    await expect(setItemRetired(movies, "x", true)).rejects.toThrow("That movie isn't in the catalog");
  });
});

describe("findCatalogItems", () => {
  it("searches titles in the category, retired ones too", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([{ id: "m1" }] as any);
    expect(await findCatalogItems(movies, "  heat ")).toEqual([{ id: "m1" }]);
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]).toMatchObject({ where: { type: "MOVIE", title: { contains: "heat", mode: "insensitive" } }, take: 20 });
  });
  it("finds nothing for blank text", async () => {
    expect(await findCatalogItems(movies, "  ")).toEqual([]);
    expect(prisma.mediaItem.findMany).not.toHaveBeenCalled();
  });
});
