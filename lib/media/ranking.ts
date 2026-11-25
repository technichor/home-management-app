import { Prisma, type MediaTier } from "@prisma/client";
import { prisma } from "@/lib/db";
import { UserError } from "@/lib/actionResult";
import { DEFAULT_RATING, updateRatings, type ComparisonOutcome } from "@/lib/elo";
import { RANK_GAP, ratingsInOrder } from "@/lib/todo";
import type { MediaTypeDef } from "@/lib/media/types";

// A person's ranking of one media type (docs/domains/media.md, Personal ranking): private, one per person per type.
// It is Domata's pairwise ranking, Model B (as in To-do): `position` is the order, ratings are kept in step with it,
// and comparing and dragging both work at any time. Only the active tiers (Love it, Like it, It's fine) are ranked;
// Skipped and Unsorted entries have no position and are never compared or re-sorted.
//
// Decided with the owner: tiers only seed the order. A movie is placed the moment it is triaged, inside its tier
// between the two neighbours whose critic scores bracket it, with a rating halfway between theirs; after that,
// comparisons and drags move it freely across tiers. "Rebuild order from tiers" puts everything back in tier-then-score
// order.

type Tx = Prisma.TransactionClient;

export const ACTIVE_TIERS = ["LOVE", "LIKE", "OKAY"] as const satisfies readonly MediaTier[];
export type ActiveTier = (typeof ACTIVE_TIERS)[number];
export const isActiveTier = (tier: MediaTier): tier is ActiveTier => (ACTIVE_TIERS as readonly MediaTier[]).includes(tier);
const tierIndex = (tier: ActiveTier) => ACTIVE_TIERS.indexOf(tier);

export const TIER_LABELS: Record<MediaTier, string> = {
  LOVE: "Love it",
  LIKE: "Like it",
  OKAY: "It's fine",
  SKIP: "Haven't seen / not for me",
  UNSORTED: "Not sorted yet",
};

/** An active entry, as ordering needs it. `score` is the item's reference score (null = none, sorts last). */
export type OrderEntry = { itemId: string; tier: ActiveTier; rating: number; score: number | null; catalogRank: number | null };

const byScoreThenRank = (a: Pick<OrderEntry, "score" | "catalogRank">, b: Pick<OrderEntry, "score" | "catalogRank">) =>
  (b.score ?? -1) - (a.score ?? -1) || (a.catalogRank ?? Infinity) - (b.catalogRank ?? Infinity);

/** The starting order: by tier (Love, Like, Fine), then by critic score (best first), then by how popular it is. */
export function seedOrder<T extends Pick<OrderEntry, "tier" | "score" | "catalogRank">>(entries: T[]): T[] {
  return [...entries].sort((a, b) => tierIndex(a.tier) - tierIndex(b.tier) || byScoreThenRank(a, b));
}

/**
 * Where a newly triaged item goes in an order (highest first), and its rating:
 * - among the entries of its own tier, before the first one with a lower score (ties go after), or after the last one;
 * - if its tier has no entries yet, before the first entry of a lower tier, or at the end;
 * - its rating is halfway between the neighbours' (RANK_GAP above or below a lone neighbour; the default when alone).
 */
export function placement(order: OrderEntry[], tier: ActiveTier, score: number | null, catalogRank: number | null = null): { index: number; rating: number } {
  const me = { score, catalogRank };
  const sameTier = order.map((e, i) => ({ e, i })).filter(({ e }) => e.tier === tier);
  let index: number;
  if (sameTier.length > 0) {
    const firstLower = sameTier.find(({ e }) => byScoreThenRank(me, e) < 0);
    index = firstLower ? firstLower.i : sameTier[sameTier.length - 1].i + 1;
  } else {
    const firstBelow = order.findIndex((e) => tierIndex(e.tier) > tierIndex(tier));
    index = firstBelow === -1 ? order.length : firstBelow;
  }
  const above = order[index - 1];
  const below = order[index];
  const rating =
    above && below ? (above.rating + below.rating) / 2 : above ? above.rating - RANK_GAP : below ? below.rating + RANK_GAP : DEFAULT_RATING;
  return { index, rating };
}

/**
 * Write positions and ratings for many entries in one statement. The numbers go as text and are cast in SQL: Prisma
 * types a number array from its first element, so a mix of whole and fractional ratings would be refused.
 */
async function writeOrder(tx: Tx, rows: { id: string; position: number; rating: number }[]) {
  if (rows.length === 0) return;
  await tx.$executeRaw`
    UPDATE "MediaRankingEntry" AS e
    SET "position" = v.position::int, "rating" = v.rating::float8, "updatedAt" = now()
    FROM unnest(${rows.map((r) => r.id)}::text[], ${rows.map((r) => String(r.position))}::text[], ${rows.map((r) => String(r.rating))}::text[]) AS v(id, position, rating)
    WHERE e.id = v.id`;
}

const ACTIVE_WHERE = { tier: { in: [...ACTIVE_TIERS] } };
const ORDER_SELECT = { id: true, itemId: true, tier: true, rating: true, position: true, comparisonCount: true, item: { select: { referenceScore: true, catalogRank: true } } } as const;

/** The person's ranking of the type, created the first time it's needed. */
export async function ensureRanking(tx: Tx, userId: string, def: MediaTypeDef) {
  return tx.mediaRanking.upsert({ where: { userId_mediaType: { userId, mediaType: def.type } }, create: { userId, mediaType: def.type }, update: {} });
}

async function activeEntries(tx: Tx, rankingId: string) {
  return tx.mediaRankingEntry.findMany({ where: { rankingId, ...ACTIVE_WHERE }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: ORDER_SELECT });
}

/** An item of this type in the catalog (a retired one too: it may be revisited), or a UserError. */
async function catalogItem(tx: Tx, def: MediaTypeDef, itemId: string) {
  const item = await tx.mediaItem.findFirst({ where: { id: itemId, type: def.type }, select: { id: true, referenceScore: true, catalogRank: true } });
  if (!item) throw new UserError(`That ${def.singular} isn't in the catalog`);
  return item;
}

/**
 * Triage one item: give it a tier. An active tier places it at once (see `placement`); Skip and Unsorted take it out of
 * the order. Returns the tier it had before (null if it had none), for Undo.
 */
export async function triageItem(userId: string, def: MediaTypeDef, itemId: string, tier: MediaTier): Promise<{ previous: MediaTier | null }> {
  if (!(tier in TIER_LABELS)) throw new UserError("Choose Love it, Like it, It's fine or Haven't seen");
  return prisma.$transaction(async (tx) => {
    const item = await catalogItem(tx, def, itemId);
    const ranking = await ensureRanking(tx, userId, def);
    const existing = await tx.mediaRankingEntry.findUnique({ where: { rankingId_itemId: { rankingId: ranking.id, itemId } } });
    const previous = existing?.tier ?? null;
    if (!isActiveTier(tier)) {
      await tx.mediaRankingEntry.upsert({
        where: { rankingId_itemId: { rankingId: ranking.id, itemId } },
        create: { rankingId: ranking.id, itemId, tier, position: null },
        update: { tier, position: null },
      });
      return { previous };
    }
    if (existing && existing.tier === tier) return { previous };

    const others = (await activeEntries(tx, ranking.id)).filter((e) => e.itemId !== itemId);
    const order: (OrderEntry & { id: string })[] = others.map((e) => ({
      id: e.id,
      itemId: e.itemId,
      tier: e.tier as ActiveTier,
      rating: e.rating,
      score: e.item.referenceScore,
      catalogRank: e.item.catalogRank,
    }));
    const { index, rating } = placement(order, tier, item.referenceScore, item.catalogRank);
    await tx.mediaRankingEntry.upsert({
      where: { rankingId_itemId: { rankingId: ranking.id, itemId } },
      create: { rankingId: ranking.id, itemId, tier, position: index, rating },
      update: { tier, position: index, rating },
    });
    // Everything from the insertion point down moves one place.
    const moved = others.flatMap((e, i) => {
      const position = i < index ? i : i + 1;
      return e.position === position ? [] : [{ id: e.id, position, rating: e.rating }];
    });
    await writeOrder(tx, moved);
    return { previous };
  });
}

/** Put the whole ranking back in tier-then-score order, with ratings to match (comparison counts are kept). */
export async function rebuildFromTiers(userId: string, def: MediaTypeDef) {
  await prisma.$transaction(async (tx) => {
    const ranking = await ensureRanking(tx, userId, def);
    const entries = await activeEntries(tx, ranking.id);
    const ordered = seedOrder(entries.map((e) => ({ id: e.id, tier: e.tier as ActiveTier, score: e.item.referenceScore, catalogRank: e.item.catalogRank })));
    const ratings = ratingsInOrder(ordered.length);
    await writeOrder(tx, ordered.map((e, i) => ({ id: e.id, position: i, rating: ratings[i] })));
  });
}

/** The caller's active entry for an item, or a UserError (another person's, or one not in the active ranking). */
async function activeEntry(tx: Tx, rankingId: string, itemId: string, def: MediaTypeDef) {
  const entry = await tx.mediaRankingEntry.findUnique({ where: { rankingId_itemId: { rankingId, itemId } } });
  if (!entry || !isActiveTier(entry.tier)) throw new UserError(`That ${def.singular} isn't in your ranking`);
  return entry;
}

/** One answer to "which do you like more?": Elo on the two ratings, then the active ranking re-sorted by rating. */
export async function recordComparison(userId: string, def: MediaTypeDef, itemAId: string, itemBId: string, outcome: ComparisonOutcome) {
  if (itemAId === itemBId) throw new UserError(`Pick two different ${def.plural}`);
  if (!["A", "B", "EQUAL"].includes(outcome)) throw new UserError("Invalid answer");
  return prisma.$transaction(async (tx) => {
    const ranking = await ensureRanking(tx, userId, def);
    // Ratings are read here, never taken from the client.
    const a = await activeEntry(tx, ranking.id, itemAId, def);
    const b = await activeEntry(tx, ranking.id, itemBId, def);
    const next = updateRatings(a.rating, b.rating, outcome);
    await tx.mediaRankingEntry.update({ where: { id: a.id }, data: { rating: next.a, comparisonCount: { increment: 1 } } });
    await tx.mediaRankingEntry.update({ where: { id: b.id }, data: { rating: next.b, comparisonCount: { increment: 1 } } });
    // A stable sort: equal ratings keep their order. Only positions that changed are written.
    const entries = await activeEntries(tx, ranking.id);
    const sorted = [...entries].sort((x, y) => y.rating - x.rating);
    await writeOrder(tx, sorted.flatMap((e, i) => (e.position === i ? [] : [{ id: e.id, position: i, rating: e.rating }])));
    return { a: next.a, b: next.b };
  });
}

/** A dragged order (every active item, top first): positions and ratings rewritten to match it. */
export async function reorderRanking(userId: string, def: MediaTypeDef, orderedItemIds: string[]) {
  await prisma.$transaction(async (tx) => {
    const ranking = await ensureRanking(tx, userId, def);
    const entries = await activeEntries(tx, ranking.id);
    const byItem = new Map(entries.map((e) => [e.itemId, e]));
    if (!Array.isArray(orderedItemIds) || orderedItemIds.length !== byItem.size || new Set(orderedItemIds).size !== byItem.size || !orderedItemIds.every((id) => byItem.has(id))) {
      throw new UserError("Your ranking changed while you were moving things. Try again.");
    }
    const ratings = ratingsInOrder(orderedItemIds.length);
    await writeOrder(tx, orderedItemIds.map((itemId, i) => ({ id: (byItem.get(itemId) as { id: string }).id, position: i, rating: ratings[i] })));
  });
}

/** How many of the person's entries are in each tier, and how many catalog items they haven't triaged yet. */
export async function tierCounts(userId: string, def: MediaTypeDef): Promise<Record<MediaTier, number>> {
  const ranking = await prisma.mediaRanking.findUnique({ where: { userId_mediaType: { userId, mediaType: def.type } } });
  const counts: Record<MediaTier, number> = { LOVE: 0, LIKE: 0, OKAY: 0, SKIP: 0, UNSORTED: 0 };
  if (ranking) {
    const groups = await prisma.mediaRankingEntry.groupBy({ by: ["tier"], where: { rankingId: ranking.id, item: { retiredAt: null } }, _count: { _all: true } });
    for (const g of groups) counts[g.tier] = g._count._all;
  }
  const triaged = counts.LOVE + counts.LIKE + counts.OKAY + counts.SKIP;
  const catalog = await prisma.mediaItem.count({ where: { type: def.type, retiredAt: null } });
  counts.UNSORTED = Math.max(catalog - triaged, 0);
  return counts;
}
