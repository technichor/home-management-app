import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: {
    mediaItem: { findFirst: vi.fn() },
    mediaWant: { upsert: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
  },
}));

import { prisma } from "@/lib/db";
import { isWanted, setWant } from "@/lib/media/wants";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(prisma.mediaItem.findFirst).mockResolvedValue({ id: "m1" } as any);
});

describe("setWant", () => {
  it("marks a catalog item of the type wanted, once, for the person", async () => {
    await setWant("u1", movies, "m1", true);
    expect(prisma.mediaItem.findFirst).toHaveBeenCalledWith({ where: { id: "m1", type: "MOVIE" }, select: { id: true } });
    expect(prisma.mediaWant.upsert).toHaveBeenCalledWith({ where: { userId_itemId: { userId: "u1", itemId: "m1" } }, create: { userId: "u1", itemId: "m1" }, update: {} });
  });

  it("unmarks it (nothing to do if it wasn't)", async () => {
    await setWant("u1", movies, "m1", false);
    expect(prisma.mediaWant.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1", itemId: "m1" } });
    expect(prisma.mediaWant.upsert).not.toHaveBeenCalled();
  });

  it("refuses an item that isn't in the type's catalog", async () => {
    vi.mocked(prisma.mediaItem.findFirst).mockResolvedValue(null);
    await expect(setWant("u1", movies, "x", true)).rejects.toThrow("That movie isn't in the catalog");
    expect(prisma.mediaWant.upsert).not.toHaveBeenCalled();
  });
});

describe("isWanted", () => {
  it("says whether the person wants the item", async () => {
    vi.mocked(prisma.mediaWant.count).mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    expect(await isWanted("u1", "m1")).toBe(true);
    expect(await isWanted("u1", "m1")).toBe(false);
    expect(prisma.mediaWant.count).toHaveBeenCalledWith({ where: { userId: "u1", itemId: "m1" } });
  });
});
