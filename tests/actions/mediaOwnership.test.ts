import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/media/access", () => ({ requireMediaMember: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { mediaRankingEntry: { findFirst: vi.fn(), count: vi.fn() }, mediaItem: { findFirst: vi.fn() }, list: { findMany: vi.fn(async () => []) } } }));
vi.mock("@/lib/media/wants", () => ({ setWant: vi.fn(), isWanted: vi.fn(async () => false) }));
vi.mock("@/lib/media/ownership", () => ({ setOwnership: vi.fn(), householdOwnership: vi.fn(), lastOwnershipChange: vi.fn() }));
vi.mock("@/lib/media/ownershipImport", () => ({ planOwnershipImport: vi.fn(), applyOwnershipImport: vi.fn() }));

import { revalidatePath } from "next/cache";
import { requireMediaMember } from "@/lib/media/access";
import { prisma } from "@/lib/db";
import { householdOwnership, lastOwnershipChange, setOwnership } from "@/lib/media/ownership";
import { applyOwnershipImport, planOwnershipImport } from "@/lib/media/ownershipImport";
import { isWanted, setWant } from "@/lib/media/wants";
import { applyOwnershipImportAction, itemDetailsAction, previewOwnershipImportAction, setOwnershipAction, setWantAction } from "@/app/(app)/media/actions";

const movies = expect.objectContaining({ type: "MOVIE" });
const counts = { owned: 1, changed: 0, notOwned: 0, unchanged: 2, notInCatalog: 0, invalid: 0 };
const plan = { fileError: null, changes: [], counts, errors: [], notInCatalog: [] };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireMediaMember).mockResolvedValue({ id: "u1", householdId: "h1" } as any);
  vi.mocked(householdOwnership).mockResolvedValue(new Map());
});

describe("media ownership actions", () => {
  it.each([
    ["setOwnershipAction", () => setOwnershipAction("movies", "m1", { owned: true })],
    ["itemDetailsAction", () => itemDetailsAction("movies", "m1")],
    ["setWantAction", () => setWantAction("movies", "m1", true)],
    ["previewOwnershipImportAction", () => previewOwnershipImportAction("movies", "x", false)],
    ["applyOwnershipImportAction", () => applyOwnershipImportAction("movies", "x", "f.csv", false)],
  ])("%s refuses someone without Media, changing nothing", async (_name, call) => {
    vi.mocked(requireMediaMember).mockRejectedValue(new Error("Media is turned off for you"));
    await expect(call()).rejects.toThrow("Media is turned off for you");
    expect(setOwnership).not.toHaveBeenCalled();
    expect(applyOwnershipImport).not.toHaveBeenCalled();
    expect(setWant).not.toHaveBeenCalled();
  });

  it("marks an item wanted, or not, for the person", async () => {
    expect(await setWantAction("movies", "m1", true)).toEqual({ ok: true });
    expect(setWant).toHaveBeenCalledWith("u1", movies, "m1", true);
    expect(revalidatePath).toHaveBeenCalledWith("/media/movies", "layout");
    expect(await setWantAction("movies", "m1", false)).toEqual({ ok: true });
    expect(setWant).toHaveBeenLastCalledWith("u1", movies, "m1", false);
  });

  it("refuses a want that isn't yes or no", async () => {
    expect(await setWantAction("movies", "m1", "yes" as never)).toEqual({ ok: false, error: "Choose wanted or not" });
    expect(setWant).not.toHaveBeenCalled();
  });

  it("sets ownership for the person's household and returns what it is now", async () => {
    vi.mocked(householdOwnership).mockResolvedValue(new Map([["m1", { ownedOn: ["DISC"], bestFormat: "DVD" } as any]]));
    expect(await setOwnershipAction("movies", "m1", { owned: true, ownedOn: ["DISC"], discFormat: "DVD" })).toEqual({ ok: true, ownership: { ownedOn: ["DISC"], bestFormat: "DVD" } });
    expect(setOwnership).toHaveBeenCalledWith("h1", "u1", movies, "m1", { owned: true, ownedOn: ["DISC"], discFormat: "DVD" });
    expect(householdOwnership).toHaveBeenCalledWith("h1", ["m1"]);
    expect(revalidatePath).toHaveBeenCalledWith("/media/movies", "layout");
    vi.mocked(householdOwnership).mockResolvedValue(new Map());
    expect(await setOwnershipAction("movies", "m1", { owned: false })).toEqual({ ok: true, ownership: null });
  });

  it.each([null, {}, { owned: "yes" }, { owned: true, ownedOn: "DISC" }])("refuses a malformed change %j", async (change) => {
    expect(await setOwnershipAction("movies", "m1", change as never)).toEqual({ ok: false, error: "Choose owned or not owned" });
    expect(setOwnership).not.toHaveBeenCalled();
  });

  describe("itemDetailsAction", () => {
    it("gives the person's tier and rank (among their active ranking) and the household's last change", async () => {
      vi.mocked(prisma.mediaRankingEntry.findFirst).mockResolvedValue({ tier: "LIKE", position: 7, rankingId: "r1" } as any);
      vi.mocked(prisma.mediaRankingEntry.count).mockResolvedValue(4);
      vi.mocked(lastOwnershipChange).mockResolvedValue({ status: "OWNED" } as any);
      vi.mocked(prisma.list.findMany).mockResolvedValueOnce([{ id: "l1", name: "Movie night" }] as any);
      vi.mocked(isWanted).mockResolvedValueOnce(true);
      const facts = { imdbVotes: 900, boxOffice: 1000, originalLanguage: "en" };
      vi.mocked(prisma.mediaItem.findFirst).mockResolvedValueOnce(facts as any);
      expect(await itemDetailsAction("movies", "m1")).toEqual({ ok: true, tier: "LIKE", rank: 5, wanted: true, facts, lastChange: { status: "OWNED" }, lists: [{ id: "l1", name: "Movie night" }] });
      expect(isWanted).toHaveBeenCalledWith("u1", "m1");
      expect(prisma.mediaItem.findFirst).toHaveBeenCalledWith({ where: { id: "m1", type: "MOVIE" }, select: { imdbVotes: true, boxOffice: true, originalLanguage: true } });
      expect(vi.mocked(prisma.list.findMany).mock.calls[0][0]!.where).toMatchObject({ kind: "MEDIA", archivedAt: null, items: { some: { mediaItemId: "m1" } } });
      expect(prisma.mediaRankingEntry.findFirst).toHaveBeenCalledWith({ where: { itemId: "m1", ranking: { userId: "u1", mediaType: "MOVIE" } }, select: { tier: true, position: true, rankingId: true } });
      expect(prisma.mediaRankingEntry.count).toHaveBeenCalledWith({ where: { rankingId: "r1", tier: { in: ["LOVE", "LIKE", "OKAY"] }, position: { lt: 7 } } });
      expect(lastOwnershipChange).toHaveBeenCalledWith("h1", "m1");
    });
    it("has no rank for a skipped or untriaged item", async () => {
      vi.mocked(prisma.mediaRankingEntry.findFirst).mockResolvedValueOnce({ tier: "NOT_SEEN", position: null, rankingId: "r1" } as any);
      expect(await itemDetailsAction("movies", "m1")).toMatchObject({ tier: "NOT_SEEN", rank: null });
      vi.mocked(prisma.mediaRankingEntry.findFirst).mockResolvedValueOnce({ tier: "UNSORTED", position: 3, rankingId: "r1" } as any);
      expect(await itemDetailsAction("movies", "m1")).toMatchObject({ tier: "UNSORTED", rank: null });
      vi.mocked(prisma.mediaRankingEntry.findFirst).mockResolvedValueOnce(null);
      vi.mocked(lastOwnershipChange).mockResolvedValueOnce(null);
      expect(await itemDetailsAction("movies", "m1")).toEqual({
        ok: true, tier: null, rank: null, wanted: false, facts: { imdbVotes: null, boxOffice: null, originalLanguage: null }, lastChange: null, lists: [],
      });
      expect(prisma.mediaRankingEntry.count).not.toHaveBeenCalled();
    });
  });

  describe("imports", () => {
    it("previews for the person's household, changing nothing", async () => {
      vi.mocked(planOwnershipImport).mockResolvedValue(plan as any);
      expect(await previewOwnershipImportAction("movies", "csv text", true)).toEqual({ ok: true, plan });
      expect(planOwnershipImport).toHaveBeenCalledWith("h1", movies, "csv text", true);
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it("applies as this person and says what changed", async () => {
      vi.mocked(applyOwnershipImport).mockResolvedValue(plan as any);
      expect(await applyOwnershipImportAction("movies", "csv text", "mine.csv", false)).toEqual({ ok: true, counts });
      expect(applyOwnershipImport).toHaveBeenCalledWith("h1", "u1", movies, "csv text", "mine.csv", false);
      expect(revalidatePath).toHaveBeenCalledWith("/media/movies", "layout");
      await applyOwnershipImportAction("movies", "csv text", "", 1 as never);
      expect(applyOwnershipImport).toHaveBeenLastCalledWith("h1", "u1", movies, "csv text", "ownership.csv", true);
    });

    it("refuses an empty or too-big file, and reports a file the parser rejects", async () => {
      expect(await previewOwnershipImportAction("movies", "  ", false)).toEqual({ ok: false, error: "The file is empty" });
      expect(await applyOwnershipImportAction("movies", 5 as never, "x", false)).toEqual({ ok: false, error: "The file is empty" });
      expect(await previewOwnershipImportAction("movies", "x".repeat(2_000_001), false)).toEqual({ ok: false, error: "The file is too big (2 MB at most)" });
      vi.mocked(planOwnershipImport).mockResolvedValue({ ...plan, fileError: 'The file has no "status" column' } as any);
      expect(await previewOwnershipImportAction("movies", "title\nx", false)).toEqual({ ok: false, error: 'The file has no "status" column' });
      vi.mocked(applyOwnershipImport).mockResolvedValue({ ...plan, fileError: "Bad file" } as any);
      expect(await applyOwnershipImportAction("movies", "title\nx", "x.csv", false)).toEqual({ ok: false, error: "Bad file" });
      expect(revalidatePath).not.toHaveBeenCalled();
    });
  });
});
