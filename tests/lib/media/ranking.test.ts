import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => {
  const prisma: any = {
    mediaItem: { findFirst: vi.fn(), count: vi.fn() },
    mediaRanking: { upsert: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    mediaRankingEntry: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), update: vi.fn(), updateMany: vi.fn(), groupBy: vi.fn(), count: vi.fn() },
    $executeRaw: vi.fn(),
  };
  prisma.$transaction = (fn: (tx: any) => unknown) => fn(prisma);
  return { prisma };
});

import { prisma } from "@/lib/db";
import {
  ACTIVE_TIERS,
  isActiveTier,
  placement,
  rebuildFromTiers,
  moveRankingEntries,
  rankingVersion,
  recordComparison,
  restoreRankingEntries,
  seedOrder,
  STALE_RANKING,
  tierCounts,
  TIER_LABELS,
  triageItem,
  type OrderEntry,
} from "@/lib/media/ranking";
import { mediaTypeDef } from "@/lib/media/types";
import { ANSWER_TIERS, isAnswerTier, tiersFor } from "@/lib/media/tiers";

const movies = mediaTypeDef("MOVIE");
const entry = (itemId: string, tier: OrderEntry["tier"], rating: number, score: number | null, catalogRank: number | null = null): OrderEntry => ({ itemId, tier, rating, score, catalogRank });

/** The rows a bulk order write sent: [id, position, rating] per row (and the tier too, with `tiers`). */
function written(call = 0, tiers = false) {
  const [, ids, positions, ratings, tierList] = vi.mocked(prisma.$executeRaw).mock.calls[call] as unknown as [unknown, string[], string[], string[], string[]];
  return ids.map((id, i) => (tiers ? [id, Number(positions[i]), Number(ratings[i]), tierList[i]] : [id, Number(positions[i]), Number(ratings[i])]));
}

/** Active entries as the database returns them, in position order. */
const dbEntry = (id: string, tier: string, rating: number, position: number, score: number | null = null, catalogRank: number | null = null, comparisonCount = 0) => ({
  id, itemId: `item-${id}`, tier, rating, position, comparisonCount, item: { referenceScore: score, catalogRank },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(prisma.mediaRanking.upsert).mockResolvedValue({ id: "r1", version: 4 } as any);
  vi.mocked(prisma.mediaRanking.update).mockResolvedValue({ version: 5 } as any);
  vi.mocked(prisma.mediaRanking.updateMany).mockResolvedValue({ count: 1 } as any);
  vi.mocked(prisma.mediaRankingEntry.upsert).mockResolvedValue({ id: "placed" } as any);
  vi.mocked(prisma.mediaItem.findFirst).mockResolvedValue({ id: "new", referenceScore: 80, catalogRank: 10 } as any);
  vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([]);
});

describe("tiers", () => {
  it("only Love it, Like it and It's fine are ranked", () => {
    expect(ACTIVE_TIERS).toEqual(["LOVE", "LIKE", "OKAY"]);
    expect(["LOVE", "LIKE", "OKAY", "NOT_FOR_ME", "NOT_SEEN", "SKIP", "UNSORTED"].map((t) => isActiveTier(t as never))).toEqual([true, true, true, false, false, false, false]);
    expect(TIER_LABELS.NOT_FOR_ME).toBe("Not for me");
    expect(TIER_LABELS.NOT_SEEN).toBe("Haven't seen it");
  });
  it("a filter for Haven't seen also finds the old combined answer, until migration 0040", () => {
    expect(tiersFor("NOT_SEEN")).toEqual(["NOT_SEEN", "SKIP"]);
    expect(tiersFor("NOT_FOR_ME")).toEqual(["NOT_FOR_ME"]);
    expect(ANSWER_TIERS).toEqual(["LOVE", "LIKE", "OKAY", "NOT_FOR_ME", "NOT_SEEN"]);
    expect([isAnswerTier("NOT_SEEN"), isAnswerTier("SKIP"), isAnswerTier("UNSORTED")]).toEqual([true, false, false]);
  });
});

describe("seedOrder", () => {
  it("orders by tier, then critic score (best first, none last), then popularity", () => {
    const order = seedOrder([
      entry("fine", "OKAY", 0, 99),
      entry("like-60", "LIKE", 0, 60),
      entry("love-none", "LOVE", 0, null),
      entry("love-90", "LOVE", 0, 90),
      entry("like-60-popular", "LIKE", 0, 60, 3),
      entry("love-90-popular", "LOVE", 0, 90, 1),
    ]);
    expect(order.map((e) => e.itemId)).toEqual(["love-90-popular", "love-90", "love-none", "like-60-popular", "like-60", "fine"]);
  });
});

describe("placement", () => {
  const order = [entry("a", "LOVE", 1600, 95), entry("b", "LOVE", 1550, 80), entry("c", "LIKE", 1500, 90), entry("d", "OKAY", 1450, 70)];

  it("goes inside its tier between the critic-score neighbours, rated halfway", () => {
    expect(placement(order, "LOVE", 85)).toEqual({ index: 1, rating: 1575 });
  });
  it("goes after its tier's last entry when it scores lowest in the tier", () => {
    expect(placement(order, "LOVE", 10)).toEqual({ index: 2, rating: 1525 });
  });
  it("goes first, a gap above, when it scores highest of all", () => {
    expect(placement(order, "LOVE", 99)).toEqual({ index: 0, rating: 1624 });
  });
  it("goes after an equal score, and treats no score as lowest", () => {
    expect(placement(order, "LOVE", 80)).toEqual({ index: 2, rating: 1525 });
    expect(placement(order, "LIKE", null)).toEqual({ index: 3, rating: 1475 });
  });
  it("an empty tier goes before the first lower tier, or at the end", () => {
    const noLike = [order[0], order[3]];
    expect(placement(noLike, "LIKE", 50)).toEqual({ index: 1, rating: 1525 });
    expect(placement([order[0]], "OKAY", 50)).toEqual({ index: 1, rating: 1576 });
  });
  it("the first entry of all gets the default rating", () => {
    expect(placement([], "LIKE", 70)).toEqual({ index: 0, rating: 1500 });
  });
  it("with tiers mixed up by comparisons, still goes among its own tier", () => {
    const mixed = [entry("like-top", "LIKE", 1700, 50), entry("love", "LOVE", 1600, 90), entry("like", "LIKE", 1500, 40)];
    expect(placement(mixed, "LIKE", 45)).toEqual({ index: 2, rating: 1550 });
  });
});

describe("triageItem", () => {
  it("refuses an unknown tier and an item that isn't in the category's catalog", async () => {
    await expect(triageItem("u1", movies, "m1", "MEH" as never)).rejects.toThrow("Choose Love it");
    // The old combined answer is never written again.
    await expect(triageItem("u1", movies, "m1", "SKIP")).rejects.toThrow("Choose Love it, Like it, It's fine, Not for me or Haven't seen it");
    vi.mocked(prisma.mediaItem.findFirst).mockResolvedValue(null);
    await expect(triageItem("u1", movies, "m1", "LOVE")).rejects.toThrow("That movie isn't in the catalog");
    expect(prisma.mediaItem.findFirst).toHaveBeenCalledWith({ where: { id: "m1", type: "MOVIE" }, select: { id: true, referenceScore: true, catalogRank: true } });
  });

  it("creates the person's ranking the first time, and places a loved movie among its tier, moving the rest down", async () => {
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([
      dbEntry("e1", "LOVE", 1600, 0, 95),
      dbEntry("e2", "LOVE", 1550, 1, 70),
      dbEntry("e3", "LIKE", 1500, 2, 90),
    ] as any);
    expect(await triageItem("u1", movies, "new", "LOVE")).toEqual({ previous: null });
    expect(prisma.mediaRanking.upsert).toHaveBeenCalledWith({ where: { userId_mediaType: { userId: "u1", mediaType: "MOVIE" } }, create: { userId: "u1", mediaType: "MOVIE" }, update: {} });
    expect(prisma.mediaRankingEntry.upsert).toHaveBeenCalledWith({
      where: { rankingId_itemId: { rankingId: "r1", itemId: "new" } },
      create: { rankingId: "r1", itemId: "new", tier: "LOVE", position: 1, rating: 1575 },
      update: { tier: "LOVE", position: 1, rating: 1575 },
    });
    expect(written()).toEqual([["e2", 2, 1550], ["e3", 3, 1500]]);
    // The change bumps the ranking's version, which also makes changes to one ranking take turns.
    expect(prisma.mediaRanking.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { version: { increment: 1 } }, select: { version: true } });
  });

  it("moving a movie to another active tier re-places it, leaving it out of its own neighbours", async () => {
    vi.mocked(prisma.mediaRankingEntry.findUnique).mockResolvedValue({ id: "eX", tier: "OKAY" } as any);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([dbEntry("e1", "LOVE", 1600, 0, 95), dbEntry("eX", "OKAY", 1500, 1, 80)].map((e, i) => (i === 1 ? { ...e, itemId: "new" } : e)) as any);
    expect(await triageItem("u1", movies, "new", "LOVE")).toEqual({ previous: "OKAY" });
    expect(vi.mocked(prisma.mediaRankingEntry.upsert).mock.calls[0][0].update).toEqual({ tier: "LOVE", position: 1, rating: 1576 });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it("the same tier again changes nothing", async () => {
    vi.mocked(prisma.mediaRankingEntry.findUnique).mockResolvedValue({ id: "eX", tier: "LIKE" } as any);
    expect(await triageItem("u1", movies, "new", "LIKE")).toEqual({ previous: "LIKE" });
    expect(prisma.mediaRankingEntry.upsert).not.toHaveBeenCalled();
  });

  it.each(["NOT_FOR_ME", "NOT_SEEN", "UNSORTED"] as const)("%s takes it out of the order, closing the gap, and never gets a position", async (tier) => {
    vi.mocked(prisma.mediaRankingEntry.findUnique).mockResolvedValue({ id: "eX", tier: "LOVE" } as any);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([dbEntry("e1", "LOVE", 1600, 0), { ...dbEntry("eX", "LOVE", 1550, 1), itemId: "new" }, dbEntry("e2", "LIKE", 1500, 2)] as any);
    expect(await triageItem("u1", movies, "new", tier)).toEqual({ previous: "LOVE" });
    expect(prisma.mediaRankingEntry.upsert).toHaveBeenCalledWith({
      where: { rankingId_itemId: { rankingId: "r1", itemId: "new" } },
      create: { rankingId: "r1", itemId: "new", tier, position: null },
      update: { tier, position: null },
    });
    expect(written(0, true)).toEqual([["e2", 1, 1500, "LIKE"]]);
  });
});

describe("rebuildFromTiers", () => {
  it("rewrites the whole active order by tier and score, with ratings to match", async () => {
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([
      dbEntry("like", "LIKE", 1900, 0, 99),
      dbEntry("love-low", "LOVE", 1400, 1, 40),
      dbEntry("love-high", "LOVE", 1300, 2, 90),
    ] as any);
    await rebuildFromTiers("u1", movies);
    expect(prisma.mediaRankingEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { rankingId: "r1", tier: { in: ["LOVE", "LIKE", "OKAY"] } } }));
    expect(written()).toEqual([["love-high", 0, 1548], ["love-low", 1, 1524], ["like", 2, 1500]]);
  });

  it("an empty ranking writes nothing", async () => {
    await rebuildFromTiers("u1", movies);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});

describe("recordComparison", () => {
  const active = (id: string, rating: number, tier = "LIKE") => ({ id, rating, tier });

  it("updates both ratings and counts from the database, then re-sorts by rating, writing only what moved", async () => {
    vi.mocked(prisma.mediaRankingEntry.findUnique).mockResolvedValueOnce(active("ea", 1500) as any).mockResolvedValueOnce(active("eb", 1500) as any);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([dbEntry("eb", "LIKE", 1484, 0), dbEntry("ex", "LIKE", 1500, 1), dbEntry("ea", "LIKE", 1516, 2)] as any);
    expect(await recordComparison("u1", movies, "item-a", "item-b", "A")).toEqual({ a: 1516, b: 1484 });
    expect(prisma.mediaRankingEntry.findUnique).toHaveBeenCalledWith({ where: { rankingId_itemId: { rankingId: "r1", itemId: "item-a" } } });
    expect(prisma.mediaRankingEntry.update).toHaveBeenCalledWith({ where: { id: "ea" }, data: { rating: 1516, comparisonCount: { increment: 1 } } });
    expect(prisma.mediaRankingEntry.update).toHaveBeenCalledWith({ where: { id: "eb" }, data: { rating: 1484, comparisonCount: { increment: 1 } } });
    expect(written()).toEqual([["ea", 0, 1516], ["eb", 2, 1484]]);
  });

  it("keeps equal ratings in their order, and writes nothing when nothing moved", async () => {
    vi.mocked(prisma.mediaRankingEntry.findUnique).mockResolvedValueOnce(active("ea", 1500) as any).mockResolvedValueOnce(active("eb", 1500) as any);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([dbEntry("ea", "LIKE", 1500, 0), dbEntry("eb", "LIKE", 1500, 1)] as any);
    expect(await recordComparison("u1", movies, "item-a", "item-b", "EQUAL")).toEqual({ a: 1500, b: 1500 });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it("re-sorts within each tier only: a Like it rated above a Love it stays below it", async () => {
    vi.mocked(prisma.mediaRankingEntry.findUnique).mockResolvedValueOnce(active("ea", 1500) as any).mockResolvedValueOnce(active("eb", 1500, "LOVE") as any);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([dbEntry("eb", "LOVE", 1484, 0), dbEntry("ex", "LOVE", 1490, 1), dbEntry("ea", "LIKE", 1516, 2)] as any);
    await recordComparison("u1", movies, "item-a", "item-b", "A");
    expect(written(0, true)).toEqual([["ex", 0, 1490, "LOVE"], ["eb", 1, 1484, "LOVE"]]);
  });

  it("refuses the same movie twice, an unknown answer, and a movie that isn't in the person's active ranking", async () => {
    await expect(recordComparison("u1", movies, "x", "x", "A")).rejects.toThrow("Pick two different movies");
    await expect(recordComparison("u1", movies, "x", "y", "MAYBE" as never)).rejects.toThrow("Invalid answer");
    vi.mocked(prisma.mediaRankingEntry.findUnique).mockResolvedValueOnce(null);
    await expect(recordComparison("u1", movies, "x", "y", "A")).rejects.toThrow("That movie isn't in your ranking");
    vi.mocked(prisma.mediaRankingEntry.findUnique).mockResolvedValueOnce(active("ea", 1500) as any).mockResolvedValueOnce(active("eb", 1500, "NOT_SEEN") as any);
    await expect(recordComparison("u1", movies, "x", "y", "B")).rejects.toThrow("That movie isn't in your ranking");
    expect(prisma.mediaRankingEntry.update).not.toHaveBeenCalled();
  });
});

describe("moveRankingEntries", () => {
  // Love it: e1, e2; Like it: e3, e4; It's fine: e5. Ratings already match the order.
  const ORDER = [dbEntry("e1", "LOVE", 1596, 0), dbEntry("e2", "LOVE", 1572, 1), dbEntry("e3", "LIKE", 1548, 2), dbEntry("e4", "LIKE", 1524, 3), dbEntry("e5", "OKAY", 1500, 4)];
  beforeEach(() => {
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue(ORDER as any);
    vi.mocked(prisma.mediaRankingEntry.count).mockImplementation((async (args: any) => args.where.id.in.filter((id: string) => /^e\d$/.test(id)).length) as any);
  });

  it("moves one down within its tier, rewriting only the places that changed, and returns the new version", async () => {
    expect(await moveRankingEntries("u1", movies, ["e1"], 1, "LOVE", 4)).toEqual({ version: 5 });
    expect(prisma.mediaRanking.updateMany).toHaveBeenCalledWith({ where: { id: "r1", version: 4 }, data: { version: { increment: 1 } } });
    expect(prisma.mediaRankingEntry.count).toHaveBeenCalledWith({ where: { rankingId: "r1", id: { in: ["e1"] } } });
    expect(written(0, true)).toEqual([["e2", 0, 1596, "LOVE"], ["e1", 1, 1572, "LOVE"]]);
  });

  it("moves one up to the very top", async () => {
    await moveRankingEntries("u1", movies, ["e2"], 0, "LOVE", 4);
    expect(written(0, true)).toEqual([["e2", 0, 1596, "LOVE"], ["e1", 1, 1572, "LOVE"]]);
  });

  it("moves one to the end, taking the tier it lands in, with ratings in order", async () => {
    await moveRankingEntries("u1", movies, ["e1"], 4, "OKAY", 4);
    expect(written(0, true)).toEqual([["e2", 0, 1596, "LOVE"], ["e3", 1, 1572, "LIKE"], ["e4", 2, 1548, "LIKE"], ["e5", 3, 1524, "OKAY"], ["e1", 4, 1500, "OKAY"]]);
  });

  it("moves across tiers: dropped at the bottom of Love it, a Like it becomes a Love it", async () => {
    await moveRankingEntries("u1", movies, ["e4"], 2, "LOVE", 4);
    expect(written(0, true)).toEqual([["e4", 2, 1548, "LOVE"], ["e3", 3, 1524, "LIKE"]]);
  });

  it("a picked block keeps its order; positions stay unique and gap-free", async () => {
    await moveRankingEntries("u1", movies, ["e5", "e2"], 0, "LOVE", 4);
    const rows = written(0, true);
    expect(rows).toEqual([["e2", 0, 1596, "LOVE"], ["e5", 1, 1572, "LOVE"], ["e1", 2, 1548, "LOVE"], ["e3", 3, 1524, "LIKE"], ["e4", 4, 1500, "LIKE"]]);
    expect(rows.map((r) => r[1]).sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it("rewrites ratings that were out of step with the order (after a comparison), even where the place is the same", async () => {
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([dbEntry("e1", "LOVE", 1610, 0), dbEntry("e2", "LOVE", 1500, 1), dbEntry("e3", "LIKE", 1480, 2)] as any);
    await moveRankingEntries("u1", movies, ["e2"], 0, "LOVE", 4);
    expect(written(0)).toEqual([["e2", 0, 1548], ["e1", 1, 1524], ["e3", 2, 1500]]);
  });

  it.each(["NOT_FOR_ME", "NOT_SEEN"] as const)("%s takes them off the board, with no position, closing the gap", async (tier) => {
    await moveRankingEntries("u1", movies, ["e2"], null, tier, 4);
    expect(prisma.mediaRankingEntry.updateMany).toHaveBeenCalledWith({ where: { rankingId: "r1", id: { in: ["e2"] } }, data: { tier, position: null } });
    expect(written(0, true)).toEqual([["e1", 0, 1572, "LOVE"], ["e3", 1, 1548, "LIKE"], ["e4", 2, 1524, "LIKE"], ["e5", 3, 1500, "OKAY"]]);
  });

  it("refuses a stale version, changing nothing", async () => {
    vi.mocked(prisma.mediaRanking.updateMany).mockResolvedValue({ count: 0 } as any);
    await expect(moveRankingEntries("u1", movies, ["e1"], 1, "LOVE", 3)).rejects.toThrow(STALE_RANKING);
    expect(STALE_RANKING).toBe("Your ranking changed in another window. Reload and try again.");
    await expect(moveRankingEntries("u1", movies, ["e1"], 1, "LOVE", "3" as never)).rejects.toThrow(STALE_RANKING);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it("refuses another person's entries (or ones that aren't there), and a bad list", async () => {
    await expect(moveRankingEntries("u1", movies, ["e1", "theirs"], 0, "LOVE", 4)).rejects.toThrow("That movie isn't in your ranking");
    for (const bad of [[], ["e1", "e1"], "e1", [7]]) {
      await expect(moveRankingEntries("u1", movies, bad as never, 0, "LOVE", 4)).rejects.toThrow("Choose the movies to move");
    }
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it("refuses a place outside the tier, an unknown tier, and taking off one that isn't on the board", async () => {
    await expect(moveRankingEntries("u1", movies, ["e1"], 4, "LOVE", 4)).rejects.toThrow("That isn't a place in Love it. Reload and try again.");
    await expect(moveRankingEntries("u1", movies, ["e1"], 0, "SKIP" as never, 4)).rejects.toThrow("Choose Love it");
    vi.mocked(prisma.mediaRankingEntry.count).mockResolvedValue(1);
    await expect(moveRankingEntries("u1", movies, ["e9"], null, "NOT_SEEN", 4)).rejects.toThrow("That movie isn't in your ranking");
    expect(prisma.mediaRankingEntry.updateMany).not.toHaveBeenCalled();
  });
});

describe("restoreRankingEntries (Undo)", () => {
  const ORDER = [dbEntry("e2", "LOVE", 1572, 0), dbEntry("e1", "LOVE", 1548, 1), dbEntry("e3", "LIKE", 1524, 2), dbEntry("e4", "LIKE", 1500, 3)];
  beforeEach(() => {
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue(ORDER as any);
    vi.mocked(prisma.mediaRankingEntry.count).mockImplementation((async (args: any) => args.where.id.in.length) as any);
  });

  it("puts moved entries back where they were, and the order with them", async () => {
    expect(await restoreRankingEntries("u1", movies, [{ entryId: "e1", position: 0, tier: "LOVE" }], 4)).toEqual({ version: 5 });
    expect(written(0, true)).toEqual([["e1", 0, 1572, "LOVE"], ["e2", 1, 1548, "LOVE"]]);
  });

  it("brings back one taken off the board (always written, with its tier)", async () => {
    await restoreRankingEntries("u1", movies, [{ entryId: "e9", position: 2, tier: "LIKE" }], 4);
    expect(written(0, true)).toEqual([["e2", 0, 1596, "LOVE"], ["e1", 1, 1572, "LOVE"], ["e9", 2, 1548, "LIKE"], ["e3", 3, 1524, "LIKE"], ["e4", 4, 1500, "LIKE"]]);
  });

  it("refuses a stale version, an order it can't put back, and nothing to undo", async () => {
    await expect(restoreRankingEntries("u1", movies, [{ entryId: "e3", position: 0, tier: "LIKE" }], 4)).rejects.toThrow(STALE_RANKING);
    await expect(restoreRankingEntries("u1", movies, "x" as never, 4)).rejects.toThrow("Nothing to undo");
    await expect(restoreRankingEntries("u1", movies, [{ entryId: "e3", position: 0, tier: "NOT_SEEN" as never }], 4)).rejects.toThrow("Nothing to undo");
    await expect(restoreRankingEntries("u1", movies, [{ entryId: "e3", position: 0, tier: "LIKE" }], null as never)).rejects.toThrow(STALE_RANKING);
    vi.mocked(prisma.mediaRanking.updateMany).mockResolvedValue({ count: 0 } as any);
    await expect(restoreRankingEntries("u1", movies, [{ entryId: "e1", position: 0, tier: "LOVE" }], 3)).rejects.toThrow(STALE_RANKING);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});

describe("rankingVersion", () => {
  it("is the ranking's version, or 0 before there is one", async () => {
    vi.mocked(prisma.mediaRanking.findUnique).mockResolvedValueOnce({ version: 7 } as any).mockResolvedValueOnce(null);
    expect(await rankingVersion("u1", movies)).toBe(7);
    expect(await rankingVersion("u1", movies)).toBe(0);
  });
});

describe("tierCounts", () => {
  it("counts each tier of the person's ranking (retired items aside), and what's left unsorted in the catalog", async () => {
    vi.mocked(prisma.mediaRanking.findUnique).mockResolvedValue({ id: "r1" } as any);
    vi.mocked(prisma.mediaRankingEntry.groupBy).mockResolvedValue([
      { tier: "LOVE", _count: { _all: 4 } },
      { tier: "NOT_FOR_ME", _count: { _all: 3 } },
      { tier: "NOT_SEEN", _count: { _all: 6 } },
      { tier: "SKIP", _count: { _all: 10 } },
      { tier: "UNSORTED", _count: { _all: 2 } },
    ] as any);
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(100);
    // The old combined answer counts as Haven't seen.
    expect(await tierCounts("u1", movies)).toEqual({ LOVE: 4, LIKE: 0, OKAY: 0, NOT_FOR_ME: 3, NOT_SEEN: 16, SKIP: 0, UNSORTED: 77 });
    expect(vi.mocked(prisma.mediaRankingEntry.groupBy).mock.calls[0][0]).toMatchObject({ where: { rankingId: "r1", item: { retiredAt: null } } });
  });

  it("with no ranking yet, everything is unsorted", async () => {
    vi.mocked(prisma.mediaRanking.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(3);
    expect(await tierCounts("u1", movies)).toEqual({ LOVE: 0, LIKE: 0, OKAY: 0, NOT_FOR_ME: 0, NOT_SEEN: 0, SKIP: 0, UNSORTED: 3 });
  });

  it("never counts below zero", async () => {
    vi.mocked(prisma.mediaRanking.findUnique).mockResolvedValue({ id: "r1" } as any);
    vi.mocked(prisma.mediaRankingEntry.groupBy).mockResolvedValue([{ tier: "LIKE", _count: { _all: 5 } }] as any);
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(2);
    expect((await tierCounts("u1", movies)).UNSORTED).toBe(0);
  });
});
