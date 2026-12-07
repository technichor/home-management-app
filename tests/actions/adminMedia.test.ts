import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireSuperuser: vi.fn(async () => ({ id: "admin" })) }));
vi.mock("@/lib/media/catalog", () => ({
  addCatalogItem: vi.fn(),
  addImdbBatch: vi.fn(),
  fetchBoxOfficeBatch: vi.fn(),
  readImdb: vi.fn(),
  setImdbTargetSize: vi.fn(),
  backfillRatingsBatch: vi.fn(),
  cancelSeed: vi.fn(),
  findCatalogItems: vi.fn(),
  resetRatings: vi.fn(),
  seedCatalogBatch: vi.fn(),
  setItemRetired: vi.fn(),
  setTargetSize: vi.fn(),
}));

import { revalidatePath } from "next/cache";
import { requireSuperuser } from "@/lib/auth";
import * as catalog from "@/lib/media/catalog";
import { CatalogSourceError } from "@/lib/media/tmdb";
import { UserError } from "@/lib/actionResult";
import {
  addItemAction,
  cancelSeedAction,
  findItemsAction,
  boxOfficeBatchAction,
  imdbBatchAction,
  ratingsBatchAction,
  readImdbAction,
  resetRatingsAction,
  seedBatchAction,
  setImdbTargetSizeAction,
  setRetiredAction,
  setTargetSizeAction,
} from "@/app/admin/media/actions";

const movies = expect.objectContaining({ type: "MOVIE" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSuperuser).mockResolvedValue({ id: "admin" } as any);
});

describe("admin media actions", () => {
  it.each([
    ["seedBatchAction", () => seedBatchAction("movies")],
    ["cancelSeedAction", () => cancelSeedAction("movies")],
    ["ratingsBatchAction", () => ratingsBatchAction("movies")],
    ["resetRatingsAction", () => resetRatingsAction("movies")],
    ["setTargetSizeAction", () => setTargetSizeAction("movies", 100)],
    ["addItemAction", () => addItemAction("movies", 1)],
    ["setRetiredAction", () => setRetiredAction("movies", "m1", true)],
    ["findItemsAction", () => findItemsAction("movies", "x")],
    ["readImdbAction", () => readImdbAction("movies")],
    ["imdbBatchAction", () => imdbBatchAction("movies")],
    ["boxOfficeBatchAction", () => boxOfficeBatchAction("movies")],
    ["setImdbTargetSizeAction", () => setImdbTargetSizeAction("movies", 3000)],
  ])("%s refuses anyone but a superuser, doing nothing", async (_name, call) => {
    vi.mocked(requireSuperuser).mockRejectedValue(new Error("Not found"));
    await expect(call()).rejects.toThrow("Not found");
    for (const fn of Object.values(catalog)) expect(fn).not.toHaveBeenCalled();
  });

  it("runs a seed batch for the category and reports it", async () => {
    vi.mocked(catalog.seedCatalogBatch).mockResolvedValue({ added: 3, refreshed: 0, done: false, removed: 0, retired: 0, nextPage: 6, lastPage: 150 });
    expect(await seedBatchAction("movies")).toEqual({ ok: true, added: 3, refreshed: 0, done: false, removed: 0, retired: 0, nextPage: 6, lastPage: 150 });
    expect(catalog.seedCatalogBatch).toHaveBeenCalledWith(movies);
    expect(revalidatePath).toHaveBeenCalledWith("/admin/media");
  });

  it("passes the rest through to the catalog", async () => {
    vi.mocked(catalog.backfillRatingsBatch).mockResolvedValue({ fetched: 2, limitReached: false, remaining: 0 });
    expect(await ratingsBatchAction("movies")).toEqual({ ok: true, fetched: 2, limitReached: false, remaining: 0 });
    expect(await cancelSeedAction("movies")).toEqual({ ok: true });
    expect(catalog.cancelSeed).toHaveBeenCalledWith(movies);
    expect(await resetRatingsAction("movies")).toEqual({ ok: true });
    expect(await setTargetSizeAction("movies", 3500)).toEqual({ ok: true });
    expect(catalog.setTargetSize).toHaveBeenCalledWith(movies, 3500);
    expect(await setRetiredAction("movies", "m1", false)).toEqual({ ok: true });
    expect(catalog.setItemRetired).toHaveBeenCalledWith(movies, "m1", false);
  });

  it("reads IMDb, adds from its list and saves the list's size, for the category", async () => {
    vi.mocked(catalog.readImdb).mockResolvedValue({ titles: 9, inCatalog: 5, queued: 2, reranked: 7 });
    expect(await readImdbAction("movies")).toEqual({ ok: true, titles: 9, inCatalog: 5, queued: 2, reranked: 7 });
    vi.mocked(catalog.addImdbBatch).mockResolvedValue({ added: 1, matched: 0, notFound: 1, remaining: 0 });
    expect(await imdbBatchAction("movies")).toEqual({ ok: true, added: 1, matched: 0, notFound: 1, remaining: 0 });
    expect(await setImdbTargetSizeAction("movies", 4000)).toEqual({ ok: true });
    expect(catalog.readImdb).toHaveBeenCalledWith(movies);
    expect(catalog.addImdbBatch).toHaveBeenCalledWith(movies);
    expect(catalog.setImdbTargetSize).toHaveBeenCalledWith(movies, 4000);
    vi.mocked(catalog.fetchBoxOfficeBatch).mockResolvedValue({ fetched: 100, remaining: 5 });
    expect(await boxOfficeBatchAction("movies")).toEqual({ ok: true, fetched: 100, remaining: 5 });
    expect(catalog.fetchBoxOfficeBatch).toHaveBeenCalledWith(movies);
  });

  it("adds an item by id and says what it was", async () => {
    vi.mocked(catalog.addCatalogItem).mockResolvedValue({ item: { title: "Heat", year: 1995 } as any, existed: true });
    expect(await addItemAction("movies", 949)).toEqual({ ok: true, title: "Heat", year: 1995, existed: true });
    expect(catalog.addCatalogItem).toHaveBeenCalledWith(movies, 949);
  });

  it("finds items without refreshing the page", async () => {
    vi.mocked(catalog.findCatalogItems).mockResolvedValue([{ id: "m1" }] as any);
    expect(await findItemsAction("movies", "heat")).toEqual({ ok: true, items: [{ id: "m1" }] });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("reports a source problem or a refusal as a message, and an unknown category", async () => {
    vi.mocked(catalog.seedCatalogBatch).mockRejectedValueOnce(new CatalogSourceError("TMDB couldn't be reached"));
    expect(await seedBatchAction("movies")).toEqual({ ok: false, error: "TMDB couldn't be reached" });
    vi.mocked(catalog.setTargetSize).mockRejectedValueOnce(new UserError("Too small"));
    expect(await setTargetSizeAction("movies", 1)).toEqual({ ok: false, error: "Too small" });
    expect(await seedBatchAction("tv")).toEqual({ ok: false, error: "There's no such category" });
  });

  it("lets anything else through", async () => {
    vi.mocked(catalog.seedCatalogBatch).mockRejectedValueOnce(new Error("db down"));
    await expect(seedBatchAction("movies")).rejects.toThrow("db down");
  });
});
