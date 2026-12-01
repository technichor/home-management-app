import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: { mediaItem: { findMany: vi.fn() }, mediaRankingEntry: { findMany: vi.fn() } } }));

import { prisma } from "@/lib/db";
import { parseTriageFilter, rankedItems, TRIAGE_BATCH, triageQueue } from "@/lib/media/rankingViews";
import { mediaTypeDef } from "@/lib/media/types";

const movies = mediaTypeDef("MOVIE");
const card = { id: "m1", title: "Heat", year: 1995, posterPath: null, runtimeMin: null, genres: [], tmdbId: 949, imdbId: "tt0113277", catalogRank: 1, referenceScore: 88, rtCriticScore: 88, metascore: null, imdbRating: null };

beforeEach(() => vi.resetAllMocks());

describe("parseTriageFilter", () => {
  it("reads a known filter, and starts on not-sorted otherwise", () => {
    expect(parseTriageFilter("LOVE")).toBe("LOVE");
    expect(parseTriageFilter("NOT_FOR_ME")).toBe("NOT_FOR_ME");
    expect(parseTriageFilter("NOT_SEEN")).toBe("NOT_SEEN");
    expect(parseTriageFilter("SKIP")).toBe("NEW");
    expect(parseTriageFilter("UNSORTED")).toBe("NEW");
    expect(parseTriageFilter(undefined)).toBe("NEW");
  });
});

describe("triageQueue", () => {
  it("not sorted yet: the category's unretired items this person hasn't given a tier, most voted first", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([{ ...card, rankingEntries: [], ownerships: [] }] as any);
    expect(await triageQueue("u1", "h1", movies, "NEW", ["seen"])).toEqual([{ ...card, tier: null, owned: null }]);
    const arg = vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]!;
    expect(arg.where).toEqual({
      type: "MOVIE",
      retiredAt: null,
      id: { notIn: ["seen"] },
      rankingEntries: { none: { ranking: { userId: "u1", mediaType: "MOVIE" }, tier: { not: "UNSORTED" } } },
    });
    expect(arg.orderBy).toEqual([{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }]);
    expect(arg.take).toBe(TRIAGE_BATCH);
    expect((arg.select as any).rankingEntries).toEqual({ where: { ranking: { userId: "u1", mediaType: "MOVIE" } }, select: { tier: true } });
    expect((arg.select as any).ownerships).toEqual({ where: { householdId: "h1", status: "OWNED" }, select: { ownedOn: true, bestFormat: true } });
  });

  it("a tier: the person's items in it, with the tier", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([{ ...card, rankingEntries: [{ tier: "LOVE" }], ownerships: [{ ownedOn: ["DISC"], bestFormat: "DVD" }] }] as any);
    expect(await triageQueue("u1", "h1", movies, "LOVE")).toEqual([{ ...card, tier: "LOVE", owned: { ownedOn: ["DISC"], bestFormat: "DVD" } }]);
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]!.where).toMatchObject({
      id: { notIn: [] },
      rankingEntries: { some: { ranking: { userId: "u1", mediaType: "MOVIE" }, tier: { in: ["LOVE"] } } },
    });
  });

  it("Haven't seen includes the old combined answer", async () => {
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([]);
    await triageQueue("u1", "h1", movies, "NOT_SEEN");
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]!.where).toMatchObject({ rankingEntries: { some: { tier: { in: ["NOT_SEEN", "SKIP"] } } } });
  });
});

describe("rankedItems", () => {
  it("the person's active ranking of the category in order, in bands, ranked from 1, with each entry's id", async () => {
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([
      { id: "e2", tier: "OKAY", rating: 1500, comparisonCount: 0, item: { ...card, id: "m2", ownerships: [] } },
      { id: "e1", tier: "LOVE", rating: 1524, comparisonCount: 3, item: { ...card, ownerships: [{ ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" }] } },
    ] as any);
    expect(await rankedItems("u1", "h1", movies)).toEqual([
      { ...card, entryId: "e1", tier: "LOVE", rank: 1, rating: 1524, comparisonCount: 3, owned: { ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" } },
      { ...card, id: "m2", entryId: "e2", tier: "OKAY", rank: 2, rating: 1500, comparisonCount: 0, owned: null },
    ]);
    expect(vi.mocked(prisma.mediaRankingEntry.findMany).mock.calls[0][0]).toMatchObject({
      where: { ranking: { userId: "u1", mediaType: "MOVIE" }, tier: { in: ["LOVE", "LIKE", "OKAY"] } },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
  });
});
