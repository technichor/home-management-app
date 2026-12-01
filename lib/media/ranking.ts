import { Prisma, type MediaTier } from "@prisma/client";
import { prisma } from "@/lib/db";
import { UserError } from "@/lib/actionResult";
import { DEFAULT_RATING, updateRatings, type ComparisonOutcome } from "@/lib/elo";
import { RANK_GAP, ratingsInOrder } from "@/lib/todo";
import type { MediaTypeDef } from "@/lib/media/types";
import { ACTIVE_TIERS, isActiveTier, isAnswerTier, TIER_LABELS, tierIndex, type ActiveTier, type AnswerTier } from "@/lib/media/tiers";
import { banded, moveBlock, restoreEntries, without } from "@/lib/media/board";

// A person's ranking of one media type (docs/domains/media.md, Personal ranking): private, one per person per type.
// It is Domata's pairwise ranking, Model B (as in To-do): `position` is the order and ratings are kept in step with it.
// Only the active tiers (Love it, Like it, It's fine) are ranked; Not for me, Haven't seen and Unsorted entries have no
// position and are never compared or re-sorted.
//
// Tiers are bands: every Love it above every Like it above every It's fine. A movie is placed the moment it is triaged,
// inside its tier between the two neighbours whose critic scores bracket it, with a rating halfway between theirs;
// after that only the person moves it, on the board (lib/media/board.ts: moving into another band changes its tier) or
// by Fine-tune's comparisons (which re-sort within each tier). Every change to the order bumps the ranking's version,
// and a move made from a stale board is refused.

type Tx = Prisma.TransactionClient;

export { ACTIVE_TIERS, isActiveTier, TIER_LABELS, type ActiveTier } from "@/lib/media/tiers";

export const STALE_RANKING = "Your ranking changed in another window. Reload and try again.";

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
 * Write positions, ratings and tiers for many entries in one statement. The values go as text and are cast in SQL:
 * Prisma types a number array from its first element, so a mix of whole and fractional ratings would be refused.
 */
async function writeOrder(tx: Tx, rows: { id: string; position: number; rating: number; tier: ActiveTier }[]) {
  if (rows.length === 0) return;
  await tx.$executeRaw`
    UPDATE "MediaRankingEntry" AS e
    SET "position" = v.position::int, "rating" = v.rating::float8, "tier" = v.tier::"MediaTier", "updatedAt" = now()
    FROM unnest(${rows.map((r) => r.id)}::text[], ${rows.map((r) => String(r.position))}::text[], ${rows.map((r) => String(r.rating))}::text[], ${rows.map((r) => r.tier)}::text[]) AS v(id, position, rating, tier)
    WHERE e.id = v.id`;
}

type Stored = { id: string; position: number | null; rating: number; tier: ActiveTier };

/** Save a new order: only the rows whose position, rating or tier changed. `ratings` is each entry's rating in it. */
async function saveOrder(tx: Tx, before: Stored[], next: { id: string; tier: ActiveTier }[], ratings: (e: { id: string }, i: number) => number) {
  const old = new Map(before.map((e) => [e.id, e]));
  const rows = next.map((e, i) => ({ id: e.id, position: i, rating: ratings(e, i), tier: e.tier }));
  await writeOrder(
    tx,
    rows.filter((r) => {
      const was = old.get(r.id);
      return !was || was.position !== r.position || was.rating !== r.rating || was.tier !== r.tier;
    })
  );
}

const ACTIVE_WHERE = { tier: { in: [...ACTIVE_TIERS] } };
const ORDER_SELECT = { id: true, itemId: true, tier: true, rating: true, position: true, comparisonCount: true, item: { select: { referenceScore: true, catalogRank: true } } } as const;

/** The person's ranking of the type, created the first time it's needed. */
export async function ensureRanking(tx: Tx, userId: string, def: MediaTypeDef) {
  return tx.mediaRanking.upsert({ where: { userId_mediaType: { userId, mediaType: def.type } }, create: { userId, mediaType: def.type }, update: {} });
}

/**
 * The person's ranking, locked for this change (changes to one ranking take turns) with its version bumped; with
 * `expected`, only if the version is still that, or a UserError. Returns its id and new version.
 */
async function lockRanking(tx: Tx, userId: string, def: MediaTypeDef, expected?: number) {
  const ranking = await ensureRanking(tx, userId, def);
  if (expected === undefined) {
    const { version } = await tx.mediaRanking.update({ where: { id: ranking.id }, data: { version: { increment: 1 } }, select: { version: true } });
    return { id: ranking.id, version };
  }
  const { count } = await tx.mediaRanking.updateMany({ where: { id: ranking.id, version: expected }, data: { version: { increment: 1 } } });
  if (count === 0) throw new UserError(STALE_RANKING);
  return { id: ranking.id, version: expected + 1 };
}

/** The active entries in order, in bands (a tier out of its band, which shouldn't happen, is put back in it). */
async function activeEntries(tx: Tx, rankingId: string) {
  const entries = await tx.mediaRankingEntry.findMany({ where: { rankingId, ...ACTIVE_WHERE }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: ORDER_SELECT });
  return banded(entries.map((e) => ({ ...e, tier: e.tier as ActiveTier })));
}

/** An item of this type in the catalog (a retired one too: it may be revisited), or a UserError. */
async function catalogItem(tx: Tx, def: MediaTypeDef, itemId: string) {
  const item = await tx.mediaItem.findFirst({ where: { id: itemId, type: def.type }, select: { id: true, referenceScore: true, catalogRank: true } });
  if (!item) throw new UserError(`That ${def.singular} isn't in the catalog`);
  return item;
}

const keepRating = (entries: Stored[]) => {
  const rating = new Map(entries.map((e) => [e.id, e.rating]));
  return (e: { id: string }) => rating.get(e.id) as number;
};

/**
 * Triage one item: give it a tier. An active tier places it at once (see `placement`); Not for me, Haven't seen and
 * Unsorted (Undo's "back to not sorted") take it out of the order, closing the gap. Returns the tier it had before
 * (null if it had none), for Undo.
 */
export async function triageItem(userId: string, def: MediaTypeDef, itemId: string, tier: MediaTier): Promise<{ previous: MediaTier | null }> {
  if (!isAnswerTier(tier) && tier !== "UNSORTED") throw new UserError("Choose Love it, Like it, It's fine, Not for me or Haven't seen it");
  return prisma.$transaction(async (tx) => {
    const item = await catalogItem(tx, def, itemId);
    const ranking = await lockRanking(tx, userId, def);
    const existing = await tx.mediaRankingEntry.findUnique({ where: { rankingId_itemId: { rankingId: ranking.id, itemId } } });
    const previous = existing?.tier ?? null;
    if (existing && existing.tier === tier) return { previous };
    const others = (await activeEntries(tx, ranking.id)).filter((e) => e.itemId !== itemId);

    if (!isActiveTier(tier)) {
      await tx.mediaRankingEntry.upsert({
        where: { rankingId_itemId: { rankingId: ranking.id, itemId } },
        create: { rankingId: ranking.id, itemId, tier, position: null },
        update: { tier, position: null },
      });
      await saveOrder(tx, others, others, keepRating(others));
      return { previous };
    }

    const order: (OrderEntry & { id: string })[] = others.map((e) => ({ id: e.id, itemId: e.itemId, tier: e.tier, rating: e.rating, score: e.item.referenceScore, catalogRank: e.item.catalogRank }));
    const { index, rating } = placement(order, tier, item.referenceScore, item.catalogRank);
    const placed = await tx.mediaRankingEntry.upsert({
      where: { rankingId_itemId: { rankingId: ranking.id, itemId } },
      create: { rankingId: ranking.id, itemId, tier, position: index, rating },
      update: { tier, position: index, rating },
    });
    // Everything from the insertion point down moves one place.
    const me = { id: placed.id, position: index, rating, tier };
    const all = [...others, me];
    await saveOrder(tx, all, [...others.slice(0, index), me, ...others.slice(index)], keepRating(all));
    return { previous };
  });
}

/** Put the whole ranking back in tier-then-score order, with ratings to match (comparison counts are kept). */
export async function rebuildFromTiers(userId: string, def: MediaTypeDef) {
  await prisma.$transaction(async (tx) => {
    const ranking = await lockRanking(tx, userId, def);
    const entries = await activeEntries(tx, ranking.id);
    const ordered = seedOrder(entries.map((e) => ({ ...e, score: e.item.referenceScore, catalogRank: e.item.catalogRank })));
    const ratings = ratingsInOrder(ordered.length);
    await saveOrder(tx, entries, ordered, (_, i) => ratings[i]);
  });
}

/** The caller's active entry for an item, or a UserError (another person's, or one not in the active ranking). */
async function activeEntry(tx: Tx, rankingId: string, itemId: string, def: MediaTypeDef) {
  const entry = await tx.mediaRankingEntry.findUnique({ where: { rankingId_itemId: { rankingId, itemId } } });
  if (!entry || !isActiveTier(entry.tier)) throw new UserError(`That ${def.singular} isn't in your ranking`);
  return entry;
}

/**
 * One answer to "which do you like more?" (Fine-tune): Elo on the two ratings, then each tier re-sorted by rating. A
 * comparison never moves a movie into another tier.
 */
export async function recordComparison(userId: string, def: MediaTypeDef, itemAId: string, itemBId: string, outcome: ComparisonOutcome) {
  if (itemAId === itemBId) throw new UserError(`Pick two different ${def.plural}`);
  if (!["A", "B", "EQUAL"].includes(outcome)) throw new UserError("Invalid answer");
  return prisma.$transaction(async (tx) => {
    const ranking = await lockRanking(tx, userId, def);
    // Ratings are read here, never taken from the client.
    const a = await activeEntry(tx, ranking.id, itemAId, def);
    const b = await activeEntry(tx, ranking.id, itemBId, def);
    const next = updateRatings(a.rating, b.rating, outcome);
    await tx.mediaRankingEntry.update({ where: { id: a.id }, data: { rating: next.a, comparisonCount: { increment: 1 } } });
    await tx.mediaRankingEntry.update({ where: { id: b.id }, data: { rating: next.b, comparisonCount: { increment: 1 } } });
    // A stable sort, by tier, then rating: equal ratings keep their order. Only positions that changed are written.
    const entries = await activeEntries(tx, ranking.id);
    const sorted = [...entries].sort((x, y) => tierIndex(x.tier) - tierIndex(y.tier) || y.rating - x.rating);
    await saveOrder(tx, entries, sorted, keepRating(entries));
    return { a: next.a, b: next.b };
  });
}

/** The entries of the caller's ranking with these ids, or a UserError (one isn't theirs, or isn't there). */
async function ownEntries(tx: Tx, rankingId: string, ids: unknown, def: MediaTypeDef): Promise<string[]> {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 1000 || !ids.every((id) => typeof id === "string") || new Set(ids).size !== ids.length) {
    throw new UserError(`Choose the ${def.plural} to move`);
  }
  const found = await tx.mediaRankingEntry.count({ where: { rankingId, id: { in: ids } } });
  if (found !== ids.length) throw new UserError(`That ${def.singular} isn't in your ranking`);
  return ids;
}

/**
 * A move on the board: the entries (keeping their order) to `toIndex` in the order without them, all in `tier`; or,
 * for Not for me or Haven't seen, out of the order (`toIndex` is then ignored). Refused if the ranking's version isn't
 * `expectedVersion` (it changed elsewhere). Only the rows whose position, tier or rating changed are written; ratings
 * are rewritten to match the order. Returns the new version.
 */
export async function moveRankingEntries(userId: string, def: MediaTypeDef, entryIds: string[], toIndex: number | null, tier: AnswerTier, expectedVersion: number) {
  if (!isAnswerTier(tier)) throw new UserError("Choose Love it, Like it, It's fine, Not for me or Haven't seen it");
  if (!Number.isInteger(expectedVersion)) throw new UserError(STALE_RANKING);
  return prisma.$transaction(async (tx) => {
    const ranking = await lockRanking(tx, userId, def, expectedVersion);
    const ids = await ownEntries(tx, ranking.id, entryIds, def);
    const entries = await activeEntries(tx, ranking.id);
    let next: Stored[] | null;
    if (isActiveTier(tier)) {
      next = moveBlock(entries, ids, toIndex as number, tier);
      if (!next) throw new UserError(`That isn't a place in ${TIER_LABELS[tier]}. Reload and try again.`);
    } else {
      if (ids.some((id) => !entries.some((e) => e.id === id))) throw new UserError(`That ${def.singular} isn't in your ranking`);
      await tx.mediaRankingEntry.updateMany({ where: { rankingId: ranking.id, id: { in: ids } }, data: { tier, position: null } });
      next = without(entries, ids);
    }
    const ratings = ratingsInOrder(next.length);
    await saveOrder(tx, entries, next, (_, i) => ratings[i]);
    return { version: ranking.version };
  });
}

export type RestoredEntry = { entryId: string; position: number; tier: ActiveTier };

/**
 * Undo a move: the entries back at the positions and tiers they had (from the board's order before the move), wherever
 * they are now (in the order, or taken out of it). Refused if the version isn't `expectedVersion`. Returns the new one.
 */
export async function restoreRankingEntries(userId: string, def: MediaTypeDef, restores: RestoredEntry[], expectedVersion: number) {
  if (!Array.isArray(restores) || !restores.every((r) => r && isActiveTier(r.tier) && Number.isInteger(r.position))) throw new UserError("Nothing to undo");
  if (!Number.isInteger(expectedVersion)) throw new UserError(STALE_RANKING);
  return prisma.$transaction(async (tx) => {
    const ranking = await lockRanking(tx, userId, def, expectedVersion);
    await ownEntries(tx, ranking.id, restores.map((r) => r.entryId), def);
    const entries = await activeEntries(tx, ranking.id);
    const back = restores.map((r) => ({ entry: { id: r.entryId, tier: r.tier, position: null, rating: 0 }, position: r.position }));
    const next = restoreEntries<Stored>(entries, back);
    if (!next) throw new UserError(STALE_RANKING);
    const ratings = ratingsInOrder(next.length);
    // Entries coming back from Not for me or Haven't seen aren't in `entries`, so they're always written.
    await saveOrder(tx, entries, next, (_, i) => ratings[i]);
    return { version: ranking.version };
  });
}

/** The ranking's version (0 before it exists), which the board sends back with each move. */
export async function rankingVersion(userId: string, def: MediaTypeDef): Promise<number> {
  const ranking = await prisma.mediaRanking.findUnique({ where: { userId_mediaType: { userId, mediaType: def.type } }, select: { version: true } });
  return ranking?.version ?? 0;
}

/** How many of the person's entries are in each tier, and how many catalog items they haven't triaged yet. */
export async function tierCounts(userId: string, def: MediaTypeDef): Promise<Record<MediaTier, number>> {
  const ranking = await prisma.mediaRanking.findUnique({ where: { userId_mediaType: { userId, mediaType: def.type } } });
  const counts: Record<MediaTier, number> = { LOVE: 0, LIKE: 0, OKAY: 0, NOT_FOR_ME: 0, NOT_SEEN: 0, SKIP: 0, UNSORTED: 0 };
  if (ranking) {
    const groups = await prisma.mediaRankingEntry.groupBy({ by: ["tier"], where: { rankingId: ranking.id, item: { retiredAt: null } }, _count: { _all: true } });
    for (const g of groups) counts[g.tier] = g._count._all;
  }
  // The old combined answer counts as Haven't seen, until migration 0040 converts it.
  counts.NOT_SEEN += counts.SKIP;
  counts.SKIP = 0;
  const triaged = counts.LOVE + counts.LIKE + counts.OKAY + counts.NOT_FOR_ME + counts.NOT_SEEN;
  const catalog = await prisma.mediaItem.count({ where: { type: def.type, retiredAt: null } });
  counts.UNSORTED = Math.max(catalog - triaged, 0);
  return counts;
}
