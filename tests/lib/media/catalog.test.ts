import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: {
    $executeRaw: vi.fn(),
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
  idForImdbId: vi.fn(),
}));
vi.mock("@/lib/media/catalogSources", () => ({ catalogSource: () => source }));
vi.mock("@/lib/media/omdb", () => ({ omdbConfigured: vi.fn(() => true), omdbScores: vi.fn() }));
vi.mock("@/lib/media/imdb", async (orig) => ({ ...(await orig<typeof import("@/lib/media/imdb")>()), readImdbTitles: vi.fn() }));

import { prisma } from "@/lib/db";
import { omdbConfigured, omdbScores } from "@/lib/media/omdb";
import { readImdbTitles } from "@/lib/media/imdb";
import {
  addCatalogItem,
  addImdbBatch,
  BOX_OFFICE_PER_BATCH,
  fetchBoxOfficeBatch,
  IMDB_PER_BATCH,
  backfillRatingsBatch,
  cancelSeed,
  catalogStatus,
  findCatalogItems,
  mapLimit,
  rankCatalog,
  RATINGS_PER_BATCH,
  readImdb,
  resetRatings,
  SEED_PAGES_PER_BATCH,
  seedCatalogBatch,
  setImdbTargetSize,
  setItemRetired,
  setTargetSize,
} from "@/lib/media/catalog";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");
const now = new Date("2026-11-25T12:00:00Z");
const started = new Date("2026-11-25T11:00:00Z");
const state = (over: object = {}) => ({ type: "MOVIE", targetSize: 3000, nextPage: null, runStartedAt: null, lastRunFinishedAt: null, imdbTargetSize: 3000, imdbReadAt: null, imdbQueue: [], ...over });
const listed = (id: number, over: object = {}) => ({ externalId: id, title: `Movie ${id}`, year: 2000, posterPath: `/${id}.jpg`, genres: ["Drama"], tmdbVoteCount: 1000 - id, tmdbVoteAverage: 7.5, originalLanguage: "en", ...over });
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
  vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([]);
  source.details.mockImplementation(async (id: number) => ({ ...listed(id), imdbId: `tt${id}`, runtimeMin: 100 + id, boxOffice: id * 1_000_000 }));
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
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ targetSize: 3000, nextPage: 31, imdbTargetSize: 4000, imdbReadAt: now, imdbQueue: ["tt1:5", "tt2:4"] }) as any);
    vi.mocked(prisma.mediaItem.count).mockResolvedValueOnce(600).mockResolvedValueOnce(2).mockResolvedValueOnce(400).mockResolvedValueOnce(190).mockResolvedValueOnce(10).mockResolvedValueOnce(450).mockResolvedValueOnce(300).mockResolvedValueOnce(20);
    expect(await catalogStatus(movies, now)).toEqual({
      configured: { source: true, ratings: true },
      sourceName: "TMDB",
      targetSize: 3000,
      active: 600,
      retired: 2,
      seed: { nextPage: 31, lastPage: 150 },
      lastSeedFinishedAt: null,
      ratings: { fetched: 400, pending: 190, noImdbId: 10 },
      imdb: { targetSize: 4000, readAt: now, listed: 450, queued: 2 },
      boxOffice: { fetched: 300, pending: 20 },
    });
    expect(prisma.mediaCatalogState.upsert).toHaveBeenCalledWith({ where: { type: "MOVIE" }, create: { type: "MOVIE" }, update: {} });
    expect(vi.mocked(prisma.mediaItem.count).mock.calls.map((c) => c[0]!.where)).toEqual([
      { type: "MOVIE", retiredAt: null },
      { type: "MOVIE", retiredAt: { not: null } },
      { type: "MOVIE", ratingsFetchedAt: { not: null } },
      { type: "MOVIE", ratingsFetchedAt: null, imdbId: { not: null } },
      { type: "MOVIE", imdbId: null },
      { type: "MOVIE", imdbListedAt: { not: null } },
      { type: "MOVIE", boxOfficeFetchedAt: { not: null } },
      { type: "MOVIE", tmdbId: { not: null }, OR: [{ boxOfficeFetchedAt: null }, { year: { gte: 2025 }, boxOfficeFetchedAt: { lt: new Date("2026-10-26T12:00:00Z") } }] },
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

describe("setImdbTargetSize", () => {
  it("saves a whole number in range, or refuses", async () => {
    await setImdbTargetSize(movies, 4000);
    expect(prisma.mediaCatalogState.upsert).toHaveBeenCalledWith({ where: { type: "MOVIE" }, create: { type: "MOVIE", imdbTargetSize: 4000 }, update: { imdbTargetSize: 4000 } });
    await expect(setImdbTargetSize(movies, 5)).rejects.toThrow("The size of IMDb's top list must be a whole number from 20 to 10,000");
  });
});

/** The ranks rankCatalog wrote, as [id, rank]. */
const ranksWritten = () => {
  const call = vi.mocked(prisma.$executeRaw).mock.calls.find((c) => (c[0] as unknown as string[]).join("").includes('"catalogRank"'));
  if (!call) return [];
  const [ids, ranks] = call.slice(1) as [string[], string[]];
  return ids.map((id, i) => [id, Number(ranks[i])]);
};

describe("rankCatalog", () => {
  const item = (id: string, imdbVotes: number | null, over: object = {}) => ({ id, title: id, year: 2000, imdbVotes, boxOffice: null, originalLanguage: null, tmdbVoteCount: 100, catalogRank: null, ...over });

  it("without box office, ranks by IMDb votes, recent releases boosted, then TMDB votes for those without, then title; writes only changes", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([
      item("old-200k", 200_000, { catalogRank: 5 }), // already right
      item("no-imdb-low", null, { tmdbVoteCount: 10 }),
      item("this-year-100k", 100_000, { year: 2026 }), // × 2.5 = 250k
      item("no-imdb-high", null, { tmdbVoteCount: 50 }),
      item("no-imdb-or-tmdb-b", null, { tmdbVoteCount: null }),
      item("no-imdb-or-tmdb-a", null, { tmdbVoteCount: null }),
      item("last-year-150k", 150_000, { year: 2025 }), // × 1.5 = 225k
      item("two-years-180k", 180_000, { year: 2024 }), // × 1.15 = 207k
      item("no-year-210k", 210_000, { year: null }),
    ] as any);
    expect(await rankCatalog(movies, now)).toBe(8);
    expect(prisma.mediaItem.findMany).toHaveBeenCalledWith({ where: { type: "MOVIE" }, select: { id: true, title: true, year: true, imdbVotes: true, boxOffice: true, originalLanguage: true, tmdbVoteCount: true, catalogRank: true } });
    expect(ranksWritten()).toEqual([
      ["this-year-100k", 1],
      ["last-year-150k", 2],
      ["no-year-210k", 3],
      ["two-years-180k", 4],
      ["no-imdb-high", 6],
      ["no-imdb-low", 7],
      ["no-imdb-or-tmdb-a", 8],
      ["no-imdb-or-tmdb-b", 9],
    ]);
  });

  it("ranks a hit with fewer votes above a flop with more, and a film not in English lower (catalogScore)", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([
      item("flop", 60_000, { boxOffice: 2_000_000 }),
      item("hit-sequel", 30_000, { boxOffice: 250_000_000 }),
      item("foreign-hit", 30_000, { boxOffice: 250_000_000, originalLanguage: "zh" }),
    ] as any);
    await rankCatalog(movies, now);
    expect(ranksWritten()).toEqual([
      ["hit-sequel", 1],
      ["foreign-hit", 2],
      ["flop", 3],
    ]);
  });

  it("writes nothing when every rank stands; the same title is ordered by id", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([item("b", 5, { title: "Same", catalogRank: 2 }), item("a", 5, { title: "Same", catalogRank: 1 })] as any);
    expect(await rankCatalog(movies)).toBe(0);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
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
      originalLanguage: "en", lastSeededAt: now, referenceScore: 75,
    });
    // The rank is rankCatalog's, at the end of the run: nothing is ranked part way.
    expect(vi.mocked(prisma.mediaItem.create).mock.calls[2][0].data).not.toHaveProperty("catalogRank");
    expect(prisma.mediaItem.findMany).not.toHaveBeenCalled();
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({ where: { id: "item-101" }, data: { imdbId: "tt101", runtimeMin: 201, detailsFetchedAt: now, boxOffice: 101_000_000, originalLanguage: "en", boxOfficeFetchedAt: now } });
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
      data: { title: "Movie 1", year: 2000, posterPath: "/1.jpg", genres: ["Drama"], tmdbVoteCount: 999, tmdbVoteAverage: 7.5, originalLanguage: "en", lastSeededAt: now, referenceScore: 91 },
    });
    expect(source.details).toHaveBeenCalledTimes(1);
    expect(source.details).toHaveBeenCalledWith(2);
  });

  it("an item the source has no details for is marked as fetched, with nothing (no box office, its listed language kept)", async () => {
    source.listPage.mockResolvedValue(page([1], 1));
    source.details.mockResolvedValue(null);
    await seedCatalogBatch(movies, now);
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({
      where: { id: "item-1" },
      data: { imdbId: null, runtimeMin: null, detailsFetchedAt: now, boxOffice: 0, boxOfficeFetchedAt: now },
    });
  });

  it("stops at the target size, then finishes the run: retires what's referenced and removes the rest it didn't find (but not IMDb's), and ranks", async () => {
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ targetSize: 30, nextPage: 2, runStartedAt: started }) as any);
    source.listPage.mockResolvedValue(page(Array.from({ length: 20 }, (_, i) => 500 + i)));
    vi.mocked(prisma.mediaItem.updateMany).mockResolvedValue({ count: 2 });
    vi.mocked(prisma.mediaItem.deleteMany).mockResolvedValue({ count: 5 });
    const r = await seedCatalogBatch(movies, now);
    // Page 2 holds ranks 21-40; only 21-30 fit.
    expect(prisma.mediaItem.create).toHaveBeenCalledTimes(10);
    expect(source.listPage).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ added: 10, refreshed: 0, done: true, removed: 5, retired: 2, nextPage: null, lastPage: 2 });
    const stale = { type: "MOVIE", addedManually: false, imdbListedAt: null, OR: [{ lastSeededAt: null }, { lastSeededAt: { lt: started } }] };
    expect(prisma.mediaItem.updateMany).toHaveBeenCalledWith({
      where: { AND: [stale, { OR: [{ rankingEntries: { some: {} } }, { ownerships: { some: {} } }, { listItems: { some: {} } }, { wants: { some: {} } }] }, { retiredAt: null }] },
      data: { retiredAt: now },
    });
    expect(prisma.mediaItem.deleteMany).toHaveBeenCalledWith({ where: { AND: [stale, { rankingEntries: { none: {} }, ownerships: { none: {} }, listItems: { none: {} }, wants: { none: {} } }] } });
    expect(prisma.mediaCatalogState.update).toHaveBeenLastCalledWith({ where: { type: "MOVIE" }, data: { nextPage: null, runStartedAt: null, lastRunFinishedAt: now } });
    expect(prisma.mediaItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { type: "MOVIE" } }));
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
      AND: [{ type: "MOVIE", addedManually: false, imdbListedAt: null, OR: [{ lastSeededAt: null }, { lastSeededAt: { lt: now } }] }, expect.anything()],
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
      imdbId: "tt949", runtimeMin: 1049, detailsFetchedAt: now, boxOffice: 949_000_000, originalLanguage: "en", boxOfficeFetchedAt: now, addedManually: true, retiredAt: null,
    };
    expect(prisma.mediaItem.upsert).toHaveBeenCalledWith({
      where: { type_tmdbId: { type: "MOVIE", tmdbId: 949 } },
      create: { type: "MOVIE", tmdbId: 949, ...fields, referenceScore: 75 },
      update: { ...fields, referenceScore: 75 },
    });
    // Ranked with the rest.
    expect(prisma.mediaItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { type: "MOVIE" } }));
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

describe("readImdb", () => {
  const title = (imdbId: string, votes: number, year: number | null = 2000) => ({ imdbId, year, votes });

  it("keeps every item's IMDb votes, marks IMDb's top list, queues what the catalog lacks, and ranks", async () => {
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ imdbTargetSize: 3 }) as any);
    vi.mocked(readImdbTitles).mockResolvedValue([
      title("tt-known", 300_000),
      title("tt-new-old", 200_000),
      title("tt-new-recent", 100_000, 2026), // × 2.5: second
      title("tt-out", 150_000), // fourth: not in a top 3
      title("tt-tie-b", 1_000),
      title("tt-tie-a", 1_000),
    ]);
    vi.mocked(prisma.mediaItem.findMany)
      .mockResolvedValueOnce([
        { id: "k", imdbId: "tt-known", imdbVotes: 250_000 },
        { id: "o", imdbId: "tt-out", imdbVotes: 150_000 },
        { id: "gone", imdbId: "tt-gone", imdbVotes: 900 },
        { id: "never", imdbId: "tt-never", imdbVotes: null },
      ] as any)
      .mockResolvedValueOnce([]);
    expect(await readImdb(movies, now)).toEqual({ titles: 6, inCatalog: 1, queued: 2, reranked: 0 });
    expect(readImdbTitles).toHaveBeenCalledWith(["movie", "tvMovie"]);
    expect(prisma.mediaItem.findMany).toHaveBeenNthCalledWith(1, { where: { type: "MOVIE", imdbId: { not: null } }, select: { id: true, imdbId: true, imdbVotes: true } });
    // Votes: k changed, o didn't; gone (no longer in the files) and never keep what they had.
    const [, ids, votes] = vi.mocked(prisma.$executeRaw).mock.calls[0] as unknown as [unknown, string[], string[]];
    expect([ids, votes]).toEqual([["k"], ["300000"]]);
    const top = ["tt-known", "tt-new-recent", "tt-new-old"];
    expect(prisma.mediaItem.updateMany).toHaveBeenNthCalledWith(1, { where: { type: "MOVIE", imdbListedAt: { not: null }, imdbId: { notIn: top } }, data: { imdbListedAt: null } });
    expect(prisma.mediaItem.updateMany).toHaveBeenNthCalledWith(2, { where: { type: "MOVIE", imdbId: { in: top } }, data: { imdbListedAt: now } });
    expect(prisma.mediaCatalogState.update).toHaveBeenCalledWith({ where: { type: "MOVIE" }, data: { imdbReadAt: now, imdbQueue: ["tt-new-recent:100000", "tt-new-old:200000"] } });
  });

  it("writes no votes when none changed; equal counts are ordered by IMDb id", async () => {
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ imdbTargetSize: 1 }) as any);
    vi.mocked(readImdbTitles).mockResolvedValue([title("tt-b", 5), title("tt-a", 5)]);
    expect(await readImdb(movies)).toMatchObject({ queued: 1 });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.mediaCatalogState.update).toHaveBeenCalledWith({ where: { type: "MOVIE" }, data: expect.objectContaining({ imdbQueue: ["tt-a:5"] }) });
  });
});

describe("addImdbBatch", () => {
  it("refuses while the source isn't set up", async () => {
    source.configured.mockReturnValue(false);
    await expect(addImdbBatch(movies, now)).rejects.toThrow("TMDB isn't set up yet");
  });

  it("adds the next titles from the queue, matches ones already here, drops ones the source lacks, and saves the rest", async () => {
    const queue = ["tt1:500", "tt2:400", "tt3:300", "tt4:200", ...Array.from({ length: IMDB_PER_BATCH }, (_, i) => `ttx${i}:1`)];
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ imdbQueue: queue }) as any);
    const ids: Record<string, number | null> = { tt1: 11, tt2: 22, tt3: null, tt4: 44 };
    source.idForImdbId.mockImplementation(async (id: string) => (id in ids ? ids[id] : 99));
    vi.mocked(prisma.mediaItem.findUnique).mockImplementation((async ({ where }: any) => (where.type_tmdbId.tmdbId === 22 ? { id: "here" } : null)) as any);
    source.details.mockImplementation(async (id: number) => (id === 44 ? null : { ...listed(id), imdbId: null, runtimeMin: 120, boxOffice: 0, originalLanguage: "fr" }));
    const r = await addImdbBatch(movies, now);
    // tt1 and the 46 ttx are added (all ttx lead to 99, so one upsert each), tt2 is here, tt3 and tt4 aren't on TMDB.
    expect(r).toEqual({ added: IMDB_PER_BATCH - 3, matched: 1, notFound: 2, remaining: 4 });
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({ where: { id: "here" }, data: { imdbId: "tt2", imdbVotes: 400, imdbListedAt: now } });
    expect(prisma.mediaItem.upsert).toHaveBeenCalledWith({
      where: { type_tmdbId: { type: "MOVIE", tmdbId: 11 } },
      create: {
        type: "MOVIE", tmdbId: 11, title: "Movie 11", year: 2000, posterPath: "/11.jpg", genres: ["Drama"], tmdbVoteCount: 989, tmdbVoteAverage: 7.5, runtimeMin: 120,
        originalLanguage: "fr", detailsFetchedAt: now, boxOffice: 0, boxOfficeFetchedAt: now, imdbId: "tt1", imdbVotes: 500, imdbListedAt: now, referenceScore: 75,
      },
      update: { imdbId: "tt1", imdbVotes: 500, imdbListedAt: now },
    });
    expect(source.details).not.toHaveBeenCalledWith(22);
    expect(prisma.mediaCatalogState.update).toHaveBeenCalledWith({ where: { type: "MOVIE" }, data: { imdbQueue: queue.slice(IMDB_PER_BATCH) } });
    // Not ranked until the queue is empty.
    expect(prisma.mediaItem.findMany).not.toHaveBeenCalled();
  });

  it("ranks the catalog once the last of the queue is added", async () => {
    vi.mocked(prisma.mediaCatalogState.upsert).mockResolvedValue(state({ imdbQueue: ["tt1:5"] }) as any);
    source.idForImdbId.mockResolvedValue(11);
    expect(await addImdbBatch(movies, now)).toEqual({ added: 1, matched: 0, notFound: 0, remaining: 0 });
    expect(prisma.mediaItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { type: "MOVIE" } }));
  });
});

describe("fetchBoxOfficeBatch", () => {
  const waiting = {
    type: "MOVIE",
    tmdbId: { not: null },
    OR: [{ boxOfficeFetchedAt: null }, { year: { gte: 2025 }, boxOfficeFetchedAt: { lt: new Date("2026-10-26T12:00:00Z") } }],
  };

  it("refuses while the source isn't set up", async () => {
    source.configured.mockReturnValue(false);
    await expect(fetchBoxOfficeBatch(movies, now)).rejects.toThrow("TMDB isn't set up yet");
  });

  it("fetches the next items waiting, highest ranked first; an item the source no longer has gets no figure; ranks when none are left", async () => {
    vi.mocked(prisma.mediaItem.findMany)
      .mockResolvedValueOnce([{ id: "a", tmdbId: 7 }, { id: "b", tmdbId: 8 }] as any)
      .mockResolvedValue([]);
    source.details.mockImplementation(async (id: number) => (id === 8 ? null : { ...listed(id), imdbId: null, runtimeMin: null, boxOffice: 5_000_000, originalLanguage: "ko" }));
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(0);
    expect(await fetchBoxOfficeBatch(movies, now)).toEqual({ fetched: 2, remaining: 0 });
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]).toEqual({
      where: waiting,
      orderBy: [{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }],
      take: BOX_OFFICE_PER_BATCH,
      select: { id: true, tmdbId: true },
    });
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({ where: { id: "a" }, data: { boxOffice: 5_000_000, originalLanguage: "ko", boxOfficeFetchedAt: now } });
    expect(prisma.mediaItem.update).toHaveBeenCalledWith({ where: { id: "b" }, data: { boxOffice: 0, boxOfficeFetchedAt: now } });
    expect(prisma.mediaItem.count).toHaveBeenCalledWith({ where: waiting });
    // rankCatalog read the whole catalog.
    expect(prisma.mediaItem.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { type: "MOVIE" } }));
  });

  it("doesn't rank while items are left, nor when there was nothing to fetch", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValueOnce([{ id: "a", tmdbId: 7 }] as any);
    vi.mocked(prisma.mediaItem.count).mockResolvedValueOnce(40);
    expect(await fetchBoxOfficeBatch(movies, now)).toEqual({ fetched: 1, remaining: 40 });
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValueOnce([]);
    vi.mocked(prisma.mediaItem.count).mockResolvedValueOnce(0);
    expect(await fetchBoxOfficeBatch(movies, now)).toEqual({ fetched: 0, remaining: 0 });
    expect(prisma.mediaItem.findMany).toHaveBeenCalledTimes(2);
  });

  it("uses the current time by default", async () => {
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(0);
    await fetchBoxOfficeBatch(movies);
    expect(prisma.mediaItem.count).toHaveBeenCalled();
  });
});
