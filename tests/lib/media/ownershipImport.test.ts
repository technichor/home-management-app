import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => {
  const prisma: any = {
    mediaItem: { findMany: vi.fn() },
    mediaOwnership: { findMany: vi.fn(), upsert: vi.fn() },
    mediaOwnershipImport: { create: vi.fn(), findMany: vi.fn() },
  };
  prisma.$transaction = (fn: (tx: any) => unknown) => fn(prisma);
  return { prisma };
});

import { prisma } from "@/lib/db";
import { applyOwnershipImport, planOwnershipImport, recentImports } from "@/lib/media/ownershipImport";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");
const header = "media_type,tmdb_id,imdb_id,title,year,status,owned_on,best_format";
const file = (...rows: string[]) => [header, ...rows].join("\n");
const item = (id: string, tmdbId: number | null, imdbId: string | null, title: string) => ({ id, tmdbId, imdbId, title, year: 2000 });
const has = (itemId: string, status: string, ownedOn: string[], bestFormat: string | null, title = itemId) => ({ itemId, status, ownedOn, bestFormat, item: { title, year: 2000 } });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([
    item("heat", 949, "tt0113277", "Heat"),
    item("gump", 13, "tt0109830", "Forrest Gump"),
    item("alien", 348, "tt0078748", "Alien"),
    item("jaws", 578, null, "Jaws"),
    item("added", null, "tt0000777", "Added By Hand"),
  ] as any);
  vi.mocked(prisma.mediaOwnership.findMany).mockResolvedValue([
    has("gump", "OWNED", ["APPLE_TV"], "DIGITAL", "Forrest Gump"),
    has("alien", "OWNED", ["DISC"], "BLURAY", "Alien"),
    has("jaws", "NOT_OWNED", [], null, "Jaws"),
    has("other", "OWNED", ["DISC"], "DVD", "Other"),
  ] as any);
});

describe("planOwnershipImport", () => {
  const sample = file(
    "MOVIE,949,tt0113277,Heat,1995,OWNED,DISC;MOVIES_ANYWHERE,UHD_BLURAY", // newly owned
    "MOVIE,,tt0109830,Forrest Gump,1994,OWNED,APPLE_TV,DIGITAL", // unchanged (matched by IMDb id)
    "MOVIE,348,,Alien,1979,OWNED,DISC,UHD_BLURAY", // a format change
    "MOVIE,578,,Jaws,1975,NOT_OWNED,,", // unchanged: still not owned
    "MOVIE,99999,,Unknown,2000,OWNED,DISC,DVD", // not in the catalog
    "MOVIE,abc,,Bad,,OWNED,," // invalid
  );

  it("previews: newly owned, changed, unchanged, not in the catalog and invalid, matching by TMDB id then IMDb id", async () => {
    const plan = await planOwnershipImport("h1", movies, sample, false);
    expect(plan.counts).toEqual({ owned: 1, changed: 1, notOwned: 0, unchanged: 2, notInCatalog: 1, invalid: 1 });
    expect(plan.changes).toEqual([
      { itemId: "heat", title: "Heat", year: 2000, kind: "owned", ownedOn: ["DISC", "MOVIES_ANYWHERE"], bestFormat: "UHD_BLURAY" },
      { itemId: "alien", title: "Alien", year: 2000, kind: "changed", ownedOn: ["DISC"], bestFormat: "UHD_BLURAY" },
    ]);
    expect(plan.notInCatalog.map((r) => r.tmdbId)).toEqual([99999]);
    expect(plan.errors).toEqual([{ row: 7, column: "tmdb_id", message: '"abc" isn\'t a TMDB id' }]);
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]!.where).toEqual({
      type: "MOVIE",
      OR: [{ tmdbId: { in: [949, 348, 578, 99999] } }, { imdbId: { in: ["tt0113277", "tt0109830"] } }],
    });
    expect(vi.mocked(prisma.mediaOwnership.findMany).mock.calls[0][0]!.where).toEqual({ householdId: "h1", item: { type: "MOVIE" } });
  });

  it("NOT_OWNED for an owned movie is a change; only movies in the file change", async () => {
    const plan = await planOwnershipImport("h1", movies, file("MOVIE,13,,Forrest Gump,,NOT_OWNED,,"), false);
    expect(plan.changes).toEqual([{ itemId: "gump", title: "Forrest Gump", year: 2000, kind: "notOwned", ownedOn: [], bestFormat: null }]);
    expect(plan.counts.notOwned).toBe(1);
  });

  it("with 'treat missing as not owned', owned movies not in the file become not owned", async () => {
    const plan = await planOwnershipImport("h1", movies, file("MOVIE,13,,Forrest Gump,,OWNED,APPLE_TV,DIGITAL"), true);
    expect(plan.changes.map((c) => [c.itemId, c.kind])).toEqual([["alien", "notOwned"], ["other", "notOwned"]]);
    expect(plan.counts).toMatchObject({ notOwned: 2, unchanged: 1 });
  });

  it("the same movie twice (once by TMDB id, once by IMDb id) is an error on the second row", async () => {
    const plan = await planOwnershipImport("h1", movies, file("MOVIE,949,,Heat,,OWNED,,", "MOVIE,,tt0113277,Heat,,OWNED,,"), false);
    expect(plan.errors).toEqual([{ row: 3, column: "imdb_id", message: "is Heat again" }]);
    expect(plan.counts.invalid).toBe(1);
    const again = await planOwnershipImport("h1", movies, file("MOVIE,,tt0113277,Heat,,OWNED,,", "MOVIE,949,,Heat,,OWNED,,"), false);
    expect(again.errors[0].column).toBe("tmdb_id");
  });

  it("an item with only an IMDb id is matched by it", async () => {
    const plan = await planOwnershipImport("h1", movies, file("MOVIE,,tt0000777,Added By Hand,,OWNED,DISC,DVD"), false);
    expect(plan.changes).toEqual([{ itemId: "added", title: "Added By Hand", year: 2000, kind: "owned", ownedOn: ["DISC"], bestFormat: "DVD" }]);
  });

  it("a different place, same format, is a change", async () => {
    const plan = await planOwnershipImport("h1", movies, file("MOVIE,13,,Forrest Gump,,OWNED,GOOGLE_TV,DIGITAL"), false);
    expect(plan.changes[0].kind).toBe("changed");
  });

  it("a file the parser rejects is reported, without reading anything", async () => {
    const plan = await planOwnershipImport("h1", movies, "title\nHeat", false);
    expect(plan.fileError).toBe('The file has no "status" column');
    expect(prisma.mediaItem.findMany).not.toHaveBeenCalled();
  });
});

describe("applyOwnershipImport", () => {
  it("writes each change as an import by this person, records the history, and changes nothing else", async () => {
    const text = file("MOVIE,949,,Heat,,OWNED,DISC,BLURAY", "MOVIE,13,,Forrest Gump,,NOT_OWNED,,", "MOVIE,348,,Alien,,OWNED,DISC,BLURAY");
    const plan = await applyOwnershipImport("h1", "u1", movies, text, "owned.csv", false);
    expect(plan.counts).toMatchObject({ owned: 1, notOwned: 1, unchanged: 1 });
    expect(prisma.mediaOwnership.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.mediaOwnership.upsert).toHaveBeenCalledWith({
      where: { householdId_itemId: { householdId: "h1", itemId: "heat" } },
      create: { householdId: "h1", itemId: "heat", status: "OWNED", ownedOn: ["DISC"], bestFormat: "BLURAY", source: "IMPORT", updatedByUserId: "u1" },
      update: { status: "OWNED", ownedOn: ["DISC"], bestFormat: "BLURAY", source: "IMPORT", updatedByUserId: "u1" },
    });
    expect(vi.mocked(prisma.mediaOwnership.upsert).mock.calls[1][0].update).toMatchObject({ status: "NOT_OWNED", ownedOn: [], bestFormat: null });
    expect(prisma.mediaOwnershipImport.create).toHaveBeenCalledWith({
      data: { householdId: "h1", mediaType: "MOVIE", byUserId: "u1", fileName: "owned.csv", ownedCount: 1, changedCount: 0, notOwnedCount: 1, unchangedCount: 1, notInCatalogCount: 0, invalidCount: 0 },
    });
  });

  it("re-importing what the household already has changes nothing (but is still recorded)", async () => {
    await applyOwnershipImport("h1", "u1", movies, file("MOVIE,13,,Forrest Gump,,OWNED,APPLE_TV,DIGITAL"), `${"x".repeat(300)}.csv`, false);
    expect(prisma.mediaOwnership.upsert).not.toHaveBeenCalled();
    expect(vi.mocked(prisma.mediaOwnershipImport.create).mock.calls[0][0].data.fileName).toHaveLength(200);
  });

  it("applies nothing from a rejected file", async () => {
    expect((await applyOwnershipImport("h1", "u1", movies, "nope", "x.csv", false)).fileError).toBeTruthy();
    expect(prisma.mediaOwnershipImport.create).not.toHaveBeenCalled();
  });
});

describe("recentImports", () => {
  it("lists the household's imports of the category, newest first, with who and what", async () => {
    vi.mocked(prisma.mediaOwnershipImport.findMany).mockResolvedValue([
      { id: "i1", fileName: "a.csv", createdAt: new Date("2026-11-24T10:00:00Z"), byUser: { firstName: "Sam", lastName: "Smith" }, ownedCount: 1, changedCount: 2, notOwnedCount: 3, unchangedCount: 4, notInCatalogCount: 5, invalidCount: 6 },
      { id: "i2", fileName: "b.csv", createdAt: new Date("2026-11-23T10:00:00Z"), byUser: null, ownedCount: 0, changedCount: 0, notOwnedCount: 0, unchangedCount: 0, notInCatalogCount: 0, invalidCount: 0 },
    ] as any);
    const rows = await recentImports("h1", movies);
    expect(rows[0]).toEqual({ id: "i1", fileName: "a.csv", at: "2026-11-24T10:00:00.000Z", by: "Sam Smith", counts: { owned: 1, changed: 2, notOwned: 3, unchanged: 4, notInCatalog: 5, invalid: 6 } });
    expect(rows[1].by).toBeNull();
    expect(vi.mocked(prisma.mediaOwnershipImport.findMany).mock.calls[0][0]).toMatchObject({ where: { householdId: "h1", mediaType: "MOVIE" }, orderBy: { createdAt: "desc" }, take: 20 });
  });
});
