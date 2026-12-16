import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: {
    mediaItem: { findFirst: vi.fn() },
    mediaOwnership: { findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() },
  },
}));

import { prisma } from "@/lib/db";
import { householdOwnership, isDigital, lastOwnershipChange, normalizeOwnership, ownershipLabel, ownershipWhere, setOwnership, shortOwnership } from "@/lib/media/ownership";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");
const sam = { firstName: "Sam", lastName: "Smith" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(prisma.mediaItem.findFirst).mockResolvedValue({ id: "m1" } as any);
});

describe("normalizeOwnership", () => {
  it("keeps the platforms in the type's order and works out the best format", () => {
    expect(normalizeOwnership(movies, ["APPLE_TV", "DISC"], "UHD_BLURAY")).toEqual({ ownedOn: ["DISC", "APPLE_TV"], bestFormat: "UHD_BLURAY" });
    expect(normalizeOwnership(movies, ["MOVIES_ANYWHERE"], null)).toEqual({ ownedOn: ["MOVIES_ANYWHERE"], bestFormat: "DIGITAL" });
    expect(normalizeOwnership(movies, ["MOVIES_ANYWHERE"], "BLURAY")).toEqual({ ownedOn: ["MOVIES_ANYWHERE"], bestFormat: "DIGITAL" });
  });
  it("a disc whose format isn't chosen yet has none; owned nowhere yet has none", () => {
    expect(normalizeOwnership(movies, ["DISC"], null)).toEqual({ ownedOn: ["DISC"], bestFormat: null });
    expect(normalizeOwnership(movies, [], null)).toEqual({ ownedOn: [], bestFormat: null });
  });
  it("refuses a platform or disc format the type doesn't have", () => {
    expect(() => normalizeOwnership(movies, ["NETFLIX" as never], null)).toThrow("A movie can't be owned on NETFLIX");
    expect(() => normalizeOwnership(movies, ["DISC"], "DIGITAL")).toThrow("Choose the disc's format: 4K UHD, Blu-ray, DVD");
  });
  it("knows a disc is physical and the rest digital", () => {
    expect(isDigital("DISC")).toBe(false);
    expect(isDigital("PRIME_VIDEO")).toBe(true);
  });
});

describe("shortOwnership", () => {
  it("is the best format, else a disc or just owned", () => {
    expect(shortOwnership({ ownedOn: ["DISC", "APPLE_TV"], bestFormat: "UHD_BLURAY" })).toBe("4K");
    expect(shortOwnership({ ownedOn: ["DISC"], bestFormat: "BLURAY" })).toBe("Blu-ray");
    expect(shortOwnership({ ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" })).toBe("Digital");
    expect(shortOwnership({ ownedOn: ["DISC"], bestFormat: null })).toBe("Disc");
    expect(shortOwnership({ ownedOn: [], bestFormat: null })).toBe("Owned");
  });
});

describe("ownershipLabel", () => {
  it("names the disc by its format, then the digital platforms", () => {
    expect(ownershipLabel({ ownedOn: ["DISC", "MOVIES_ANYWHERE"], bestFormat: "UHD_BLURAY" })).toBe("4K disc · Movies Anywhere");
    expect(ownershipLabel({ ownedOn: ["DISC"], bestFormat: "BLURAY" })).toBe("Blu-ray disc");
    expect(ownershipLabel({ ownedOn: ["DISC"], bestFormat: null })).toBe("Disc");
    expect(ownershipLabel({ ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" })).toBe("Apple TV");
    expect(ownershipLabel({ ownedOn: [], bestFormat: null })).toBe("Owned");
  });
});

describe("householdOwnership", () => {
  it("reads only the household's owned rows for those items, with who last changed them", async () => {
    vi.mocked(prisma.mediaOwnership.findMany).mockResolvedValue([
      { itemId: "m1", ownedOn: ["DISC"], bestFormat: "DVD", source: "MANUAL", updatedAt: new Date("2026-11-20T10:00:00Z"), updatedBy: sam },
      { itemId: "m2", ownedOn: [], bestFormat: null, source: "IMPORT", updatedAt: new Date("2026-11-21T10:00:00Z"), updatedBy: null },
    ] as any);
    const map = await householdOwnership("h1", ["m1", "m2"]);
    expect(map.get("m1")).toEqual({ ownedOn: ["DISC"], bestFormat: "DVD", source: "MANUAL", updatedBy: "Sam Smith", updatedAt: "2026-11-20T10:00:00.000Z" });
    expect(map.get("m2")?.updatedBy).toBeNull();
    expect(vi.mocked(prisma.mediaOwnership.findMany).mock.calls[0][0]!.where).toEqual({ householdId: "h1", itemId: { in: ["m1", "m2"] }, status: "OWNED" });
  });
  it("asks for nothing when there are no items", async () => {
    expect(await householdOwnership("h1", [])).toEqual(new Map());
    expect(prisma.mediaOwnership.findMany).not.toHaveBeenCalled();
  });
});

describe("lastOwnershipChange", () => {
  it("is the household's last change to the item, owned or not, or nothing", async () => {
    vi.mocked(prisma.mediaOwnership.findUnique).mockResolvedValueOnce({ status: "NOT_OWNED", source: "IMPORT", updatedAt: new Date("2026-11-22T00:00:00Z"), updatedBy: sam } as any);
    expect(await lastOwnershipChange("h1", "m1")).toEqual({ status: "NOT_OWNED", source: "IMPORT", updatedAt: "2026-11-22T00:00:00.000Z", updatedBy: "Sam Smith" });
    expect(vi.mocked(prisma.mediaOwnership.findUnique).mock.calls[0][0].where).toEqual({ householdId_itemId: { householdId: "h1", itemId: "m1" } });
    vi.mocked(prisma.mediaOwnership.findUnique).mockResolvedValueOnce({ status: "OWNED", source: "MANUAL", updatedAt: new Date("2026-11-22T00:00:00Z"), updatedBy: null } as any);
    expect((await lastOwnershipChange("h1", "m1"))?.updatedBy).toBeNull();
    vi.mocked(prisma.mediaOwnership.findUnique).mockResolvedValueOnce(null);
    expect(await lastOwnershipChange("h1", "m1")).toBeNull();
  });
});

describe("setOwnership", () => {
  it("marks an item owned for the household, by hand, by this person", async () => {
    expect(await setOwnership("h1", "u1", movies, "m1", { owned: true, ownedOn: ["DISC"], discFormat: "BLURAY" })).toEqual({ ownedOn: ["DISC"], bestFormat: "BLURAY" });
    const data = { status: "OWNED", ownedOn: ["DISC"], bestFormat: "BLURAY", source: "MANUAL", updatedByUserId: "u1" };
    expect(prisma.mediaOwnership.upsert).toHaveBeenCalledWith({ where: { householdId_itemId: { householdId: "h1", itemId: "m1" } }, create: { householdId: "h1", itemId: "m1", ...data }, update: data });
    expect(prisma.mediaItem.findFirst).toHaveBeenCalledWith({ where: { id: "m1", type: "MOVIE" }, select: { id: true } });
  });
  it("owned with nowhere chosen yet, and not owned (kept as a row for its history)", async () => {
    await setOwnership("h1", "u1", movies, "m1", { owned: true });
    expect(vi.mocked(prisma.mediaOwnership.upsert).mock.calls[0][0].update).toMatchObject({ status: "OWNED", ownedOn: [], bestFormat: null });
    await setOwnership("h1", "u1", movies, "m1", { owned: false, ownedOn: ["DISC"] });
    expect(vi.mocked(prisma.mediaOwnership.upsert).mock.calls[1][0].update).toMatchObject({ status: "NOT_OWNED", ownedOn: [], bestFormat: null });
  });
  it("refuses an item that isn't in the category's catalog, or a bad platform", async () => {
    vi.mocked(prisma.mediaItem.findFirst).mockResolvedValueOnce(null);
    await expect(setOwnership("h1", "u1", movies, "x", { owned: true })).rejects.toThrow("That movie isn't in the catalog");
    await expect(setOwnership("h1", "u1", movies, "m1", { owned: true, ownedOn: ["VHS" as never] })).rejects.toThrow("A movie can't be owned on VHS");
    expect(prisma.mediaOwnership.upsert).not.toHaveBeenCalled();
  });
});

describe("ownershipWhere", () => {
  const owned = { householdId: "h1", status: "OWNED" };
  const none = { owned: null, where: null, format: null };
  it("adds nothing without a filter", () => {
    expect(ownershipWhere(movies, "h1", none)).toEqual([]);
  });
  it("owned, not owned and upgrades (owned with no 4K disc, a missing format included)", () => {
    expect(ownershipWhere(movies, "h1", { ...none, owned: "yes" })).toEqual([{ ownerships: { some: owned } }]);
    expect(ownershipWhere(movies, "h1", { ...none, owned: "no" })).toEqual([{ ownerships: { none: owned } }]);
    expect(ownershipWhere(movies, "h1", { ...none, owned: "upgrades" })).toEqual([
      { ownerships: { some: { ...owned, OR: [{ bestFormat: null }, { bestFormat: { not: "UHD_BLURAY" } }] } } },
    ]);
  });
  it("where: on disc, any digital, or one platform; and a best format", () => {
    expect(ownershipWhere(movies, "h1", { ...none, where: "disc" })).toEqual([{ ownerships: { some: { ...owned, ownedOn: { has: "DISC" } } } }]);
    expect(ownershipWhere(movies, "h1", { ...none, where: "digital" })).toEqual([
      { ownerships: { some: { ...owned, ownedOn: { hasSome: ["MOVIES_ANYWHERE", "FANDANGO_AT_HOME", "APPLE_TV", "GOOGLE_TV", "PRIME_VIDEO", "OTHER"] } } } },
    ]);
    expect(ownershipWhere(movies, "h1", { ...none, where: "APPLE_TV", format: "DIGITAL" })).toEqual([
      { ownerships: { some: { ...owned, ownedOn: { has: "APPLE_TV" } } } },
      { ownerships: { some: { ...owned, bestFormat: "DIGITAL" } } },
    ]);
  });
});
