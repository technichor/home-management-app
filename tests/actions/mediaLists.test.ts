import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/media/access", () => ({ requireMediaMember: vi.fn() }));
vi.mock("@/lib/db", () => {
  const prisma: any = {
    list: { findUnique: vi.fn(), update: vi.fn(async () => ({})) },
    listItem: { deleteMany: vi.fn(), findMany: vi.fn(), update: vi.fn(async () => ({})) },
    mediaItem: { findMany: vi.fn() },
  };
  prisma.$transaction = vi.fn(async (ops: unknown[]) => Promise.all(ops));
  return { prisma };
});
vi.mock("@/lib/media/lists", () => ({
  addToMediaList: vi.fn(),
  createMediaList: vi.fn(),
  importIntoMediaList: vi.fn(),
  listsForItem: vi.fn(),
  orderedListItems: vi.fn(),
  saveTopAsList: vi.fn(),
}));

import { revalidatePath } from "next/cache";
import { requireMediaMember } from "@/lib/media/access";
import { prisma } from "@/lib/db";
import * as lists from "@/lib/media/lists";
import {
  addToMediaListAction,
  createMediaListAction,
  importMediaListAction,
  listsForItemAction,
  removeFromMediaListAction,
  saveTopAsListAction,
  searchCatalogAction,
  setMediaOrderAction,
} from "@/app/(app)/media/listActions";

const movies = expect.objectContaining({ type: "MOVIE" });
const me = { id: "u1", householdId: "h1", role: "MEMBER" };
const list = (over: object = {}) => ({ id: "l1", householdId: "h1", kind: "MEDIA", mediaType: "MOVIE", mediaOrder: "RANKING", ownerUserId: "u1", sharedWithHousehold: false, shares: [], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireMediaMember).mockResolvedValue(me as any);
  vi.mocked(prisma.list.findUnique).mockResolvedValue(list() as any);
});

describe("media list actions", () => {
  it.each([
    ["createMediaListAction", () => createMediaListAction("movies", "x")],
    ["addToMediaListAction", () => addToMediaListAction("l1", "m1")],
    ["removeFromMediaListAction", () => removeFromMediaListAction("l1", "m1")],
    ["setMediaOrderAction", () => setMediaOrderAction("l1", "LIST")],
    ["saveTopAsListAction", () => saveTopAsListAction("movies", 10, "x")],
    ["listsForItemAction", () => listsForItemAction("movies", "m1")],
    ["searchCatalogAction", () => searchCatalogAction("movies", "heat")],
    ["importMediaListAction", () => importMediaListAction("l1", "tmdb_id\n1")],
  ])("%s refuses someone without Media, changing nothing", async (_name, call) => {
    vi.mocked(requireMediaMember).mockRejectedValue(new Error("Media is turned off for you"));
    await expect(call()).rejects.toThrow("Media is turned off for you");
    for (const fn of Object.values(lists)) expect(fn).not.toHaveBeenCalled();
    expect(prisma.listItem.deleteMany).not.toHaveBeenCalled();
  });

  it("creates a list of the category for the person", async () => {
    vi.mocked(lists.createMediaList).mockResolvedValue({ id: "new" } as any);
    expect(await createMediaListAction("movies", "Movie night")).toEqual({ ok: true, id: "new" });
    expect(lists.createMediaList).toHaveBeenCalledWith(me, movies, "Movie night");
    await createMediaListAction("movies", undefined as never);
    expect(lists.createMediaList).toHaveBeenLastCalledWith(me, movies, "");
    expect(revalidatePath).toHaveBeenCalledWith("/media/movies/lists");
    expect(await createMediaListAction("tv", "x")).toEqual({ ok: false, error: "There's no such category" });
  });

  it("adds an item to a list the person can change, and says when it's already there", async () => {
    vi.mocked(lists.addToMediaList).mockResolvedValueOnce({ added: 1, skipped: 0 }).mockResolvedValueOnce({ added: 0, skipped: 1 });
    expect(await addToMediaListAction("l1", "m1")).toEqual({ ok: true });
    expect(lists.addToMediaList).toHaveBeenCalledWith("l1", movies, ["m1"]);
    expect(revalidatePath).toHaveBeenCalledWith("/lists/l1");
    expect(await addToMediaListAction("l1", "m1")).toEqual({ ok: false, error: "It's already on this list" });
  });

  it("refuses a list that isn't there, isn't the caller's to see, isn't a media list, or is view-only", async () => {
    vi.mocked(prisma.list.findUnique).mockResolvedValueOnce(null);
    expect(await addToMediaListAction("nope", "m1")).toEqual({ ok: false, error: "List not found" });
    vi.mocked(prisma.list.findUnique).mockResolvedValueOnce(list({ householdId: "h2", ownerUserId: "u9" }) as any);
    expect(await addToMediaListAction("l1", "m1")).toEqual({ ok: false, error: "List not found" });
    vi.mocked(prisma.list.findUnique).mockResolvedValueOnce(list({ kind: "STANDARD", mediaType: null }) as any);
    expect(await addToMediaListAction("l1", "m1")).toEqual({ ok: false, error: "List not found" });
    vi.mocked(prisma.list.findUnique).mockResolvedValueOnce(list({ kind: "MEDIA", mediaType: null }) as any);
    expect(await addToMediaListAction("l1", "m1")).toEqual({ ok: false, error: "List not found" });
    vi.mocked(prisma.list.findUnique).mockResolvedValueOnce(list({ householdId: "h2", ownerUserId: "u9", shares: [{ userId: "u1", canEdit: false }] }) as any);
    expect(await addToMediaListAction("l1", "m1")).toEqual({ ok: false, error: "This list is shared with you to view, not to change" });
    expect(lists.addToMediaList).not.toHaveBeenCalled();
  });

  it("removes an item from a list", async () => {
    expect(await removeFromMediaListAction("l1", "m1")).toEqual({ ok: true });
    expect(prisma.listItem.deleteMany).toHaveBeenCalledWith({ where: { listId: "l1", mediaItemId: "m1" } });
  });

  describe("setMediaOrderAction", () => {
    it("switching to its own order keeps the order it shows as its positions", async () => {
      vi.mocked(prisma.listItem.findMany).mockResolvedValue([{ id: "a", mediaItemId: "m1", position: 0 }] as any);
      vi.mocked(lists.orderedListItems).mockResolvedValue([
        { id: "b", mediaItemId: "m2", position: 1 },
        { id: "a", mediaItemId: "m1", position: 0 },
        { id: "c", mediaItemId: "m3", position: 2 },
      ] as any);
      expect(await setMediaOrderAction("l1", "LIST")).toEqual({ ok: true });
      expect(prisma.listItem.update).toHaveBeenCalledTimes(2);
      expect(prisma.listItem.update).toHaveBeenCalledWith({ where: { id: "b" }, data: { position: 0 } });
      expect(prisma.listItem.update).toHaveBeenCalledWith({ where: { id: "a" }, data: { position: 1 } });
      expect(prisma.list.update).toHaveBeenCalledWith({ where: { id: "l1" }, data: { mediaOrder: "LIST" } });
    });

    it("following the ranking again turns pairwise off", async () => {
      vi.mocked(prisma.list.findUnique).mockResolvedValue(list({ mediaOrder: "LIST" }) as any);
      expect(await setMediaOrderAction("l1", "RANKING")).toEqual({ ok: true });
      expect(prisma.list.update).toHaveBeenCalledWith({ where: { id: "l1" }, data: { mediaOrder: "RANKING", sortMode: "MANUAL" } });
      expect(lists.orderedListItems).not.toHaveBeenCalled();
    });

    it("the same order changes nothing; only the owner chooses; and only the two orders", async () => {
      expect(await setMediaOrderAction("l1", "RANKING")).toEqual({ ok: true });
      expect(prisma.list.update).not.toHaveBeenCalled();
      vi.mocked(prisma.list.findUnique).mockResolvedValue(list({ ownerUserId: "u2", sharedWithHousehold: true }) as any);
      expect(await setMediaOrderAction("l1", "LIST")).toEqual({ ok: false, error: "Only the list's owner can do that" });
      expect(await setMediaOrderAction("l1", "RANDOM" as never)).toEqual({ ok: false, error: "Choose an order" });
    });
  });

  it("saves the top N as a list", async () => {
    vi.mocked(lists.saveTopAsList).mockResolvedValue({ id: "top" } as any);
    expect(await saveTopAsListAction("movies", 100, "My top 100")).toEqual({ ok: true, id: "top" });
    expect(lists.saveTopAsList).toHaveBeenCalledWith(me, movies, 100, "My top 100");
    await saveTopAsListAction("movies", 5, null as never);
    expect(lists.saveTopAsList).toHaveBeenLastCalledWith(me, movies, 5, "");
  });

  it("gives the person's lists for an item", async () => {
    vi.mocked(lists.listsForItem).mockResolvedValue([{ id: "l1", name: "A", has: true }]);
    expect(await listsForItemAction("movies", "m1")).toEqual({ ok: true, lists: [{ id: "l1", name: "A", has: true }] });
    expect(lists.listsForItem).toHaveBeenCalledWith(me, movies, "m1");
  });

  it("searches the category's active catalog by title, and nothing for blank text", async () => {
    const card = { id: "m1", title: "Heat", year: 1995, posterPath: null, runtimeMin: null, genres: [], tmdbId: 949, imdbId: null, catalogRank: 1, referenceScore: null, rtCriticScore: null, metascore: null, imdbRating: null };
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([card] as any);
    expect(await searchCatalogAction("movies", " heat ")).toEqual({ ok: true, items: [card] });
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]).toMatchObject({ where: { type: "MOVIE", retiredAt: null, title: { contains: "heat", mode: "insensitive" } }, take: 12 });
    expect(await searchCatalogAction("movies", "  ")).toEqual({ ok: true, items: [] });
    expect(await searchCatalogAction("movies", undefined as never)).toEqual({ ok: true, items: [] });
    expect(prisma.mediaItem.findMany).toHaveBeenCalledTimes(1);
  });

  it("imports into a list the person can change, and refuses an empty file", async () => {
    vi.mocked(lists.importIntoMediaList).mockResolvedValue({ added: 2, skipped: 0, unknown: [5], errors: [] });
    expect(await importMediaListAction("l1", "tmdb_id\n1")).toEqual({ ok: true, added: 2, skipped: 0, unknown: [5], errors: [] });
    expect(lists.importIntoMediaList).toHaveBeenCalledWith("l1", movies, "tmdb_id\n1");
    expect(await importMediaListAction("l1", "  ")).toEqual({ ok: false, error: "The file is empty" });
    expect(await importMediaListAction("l1", 7 as never)).toEqual({ ok: false, error: "The file is empty" });
  });
});
