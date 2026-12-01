import type { MediaTier, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { MEDIA_CARD_SELECT, toMediaCard, type MediaCard } from "@/lib/media/items";
import type { Ownership } from "@/lib/media/ownership";
import { banded } from "@/lib/media/board";
import { ACTIVE_TIERS, tiersFor, type ActiveTier } from "@/lib/media/tiers";
import type { MediaTypeDef } from "@/lib/media/types";

// What the ranking screens show: the triage queue, and the person's ranking in order, each with the household's
// ownership. Only the person's own ranking is ever read (by their user id); nothing here is shared.

/** Which items triage walks through: those not sorted yet, or one tier's, to revisit. */
export const TRIAGE_FILTERS = ["NEW", "LOVE", "LIKE", "OKAY", "NOT_FOR_ME", "NOT_SEEN"] as const;
export type TriageFilter = (typeof TRIAGE_FILTERS)[number];
export const parseTriageFilter = (value: string | undefined): TriageFilter =>
  (TRIAGE_FILTERS as readonly string[]).includes(value ?? "") ? (value as TriageFilter) : "NEW";

export const TRIAGE_BATCH = 40;

export type TriageCard = MediaCard & { tier: MediaTier | null; owned: Ownership | null };

/** The household's ownership of an item, in a select (only an owned row comes back). */
const ownedBy = (householdId: string) => ({ where: { householdId, status: "OWNED" as const }, select: { ownedOn: true, bestFormat: true } });

/**
 * The next items for triage, most voted first, leaving out `exclude` (those already on screen or just answered).
 * Not sorted yet = in the catalog (not retired) with no tier from this person.
 */
export async function triageQueue(
  userId: string,
  householdId: string,
  def: MediaTypeDef,
  filter: TriageFilter,
  exclude: string[] = [],
  take = TRIAGE_BATCH
): Promise<TriageCard[]> {
  const mine = { ranking: { userId, mediaType: def.type } };
  const where: Prisma.MediaItemWhereInput = {
    type: def.type,
    retiredAt: null,
    id: { notIn: exclude },
    rankingEntries: filter === "NEW" ? { none: { ...mine, tier: { not: "UNSORTED" } } } : { some: { ...mine, tier: { in: tiersFor(filter) } } },
  };
  const items = await prisma.mediaItem.findMany({
    where,
    orderBy: [{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }],
    take,
    select: { ...MEDIA_CARD_SELECT, rankingEntries: { where: mine, select: { tier: true } }, ownerships: ownedBy(householdId) },
  });
  return items.map(({ rankingEntries, ownerships, ...item }) => ({ ...toMediaCard(item), tier: rankingEntries[0]?.tier ?? null, owned: ownerships[0] ?? null }));
}

export type RankedCard = MediaCard & { entryId: string; tier: ActiveTier; rank: number; rating: number; comparisonCount: number; owned: Ownership | null };

/** The person's active ranking (Love it, Like it, It's fine) in order, in bands, ranks from 1. */
export async function rankedItems(userId: string, householdId: string, def: MediaTypeDef): Promise<RankedCard[]> {
  const entries = await prisma.mediaRankingEntry.findMany({
    where: { ranking: { userId, mediaType: def.type }, tier: { in: [...ACTIVE_TIERS] } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true, tier: true, rating: true, comparisonCount: true, item: { select: { ...MEDIA_CARD_SELECT, ownerships: ownedBy(householdId) } } },
  });
  return banded(entries.map((e) => ({ ...e, tier: e.tier as ActiveTier }))).map((e, i) => {
    const { ownerships, ...item } = e.item;
    return { ...toMediaCard(item), entryId: e.id, tier: e.tier, rank: i + 1, rating: e.rating, comparisonCount: e.comparisonCount, owned: ownerships[0] ?? null };
  });
}
