"use server";

import { revalidatePath } from "next/cache";
import type { MediaFormat, MediaPlatform, MediaTier } from "@prisma/client";
import { prisma } from "@/lib/db";
import { attempt, UserError } from "@/lib/actionResult";
import type { ComparisonOutcome } from "@/lib/elo";
import { requireMediaMember } from "@/lib/media/access";
import { moveRankingEntries, rebuildFromTiers, recordComparison, restoreRankingEntries, triageItem, type RestoredEntry } from "@/lib/media/ranking";
import type { AnswerTier } from "@/lib/media/tiers";
import { parseTriageFilter, triageQueue } from "@/lib/media/rankingViews";
import { mediaTypeBySlug, type MediaTypeDef } from "@/lib/media/types";
import { householdOwnership, lastOwnershipChange, setOwnership } from "@/lib/media/ownership";
import { applyOwnershipImport, planOwnershipImport } from "@/lib/media/ownershipImport";
import { ACTIVE_TIERS } from "@/lib/media/tiers";
import { visibleListsWhere } from "@/lib/listAccess";
import { isWanted, setWant } from "@/lib/media/wants";

// Media's server actions. They are public endpoints: each one requires a signed-in member who has turned Media on, and
// only ever reads or changes that person's own ranking (rankings are private) or their household's ownership.

function typeOf(slug: string): MediaTypeDef {
  const def = mediaTypeBySlug(slug);
  if (!def) throw new UserError("There's no such category");
  return def;
}

const refresh = (slug: string) => revalidatePath(`/media/${slug}`, "layout");

/** Give an item a tier (Love it, Like it, It's fine, Not for me, Haven't seen it, or back to Unsorted for Undo). */
export async function triageAction(slug: string, itemId: string, tier: MediaTier) {
  const me = await requireMediaMember();
  return attempt(async () => {
    const result = await triageItem(me.id, typeOf(slug), itemId, tier);
    refresh(slug);
    return result;
  });
}

/** The next items for triage, leaving out those already on screen. */
export async function triageQueueAction(slug: string, filter: string, exclude: string[]) {
  const me = await requireMediaMember();
  return attempt(async () => {
    const ids = Array.isArray(exclude) ? exclude.filter((id) => typeof id === "string").slice(0, 1000) : [];
    return { items: await triageQueue(me.id, me.householdId, typeOf(slug), parseTriageFilter(filter), ids) };
  });
}

export async function compareAction(slug: string, itemAId: string, itemBId: string, outcome: ComparisonOutcome) {
  const me = await requireMediaMember();
  return attempt(async () => {
    const result = await recordComparison(me.id, typeOf(slug), itemAId, itemBId, outcome);
    refresh(slug);
    return result;
  });
}

/**
 * A move on the ranking board (see moveRankingEntries). The board has already shown it, so the page isn't refreshed;
 * other screens read the ranking afresh when opened.
 */
export async function moveRankingEntriesAction(slug: string, entryIds: string[], toIndex: number | null, tier: AnswerTier, expectedVersion: number) {
  const me = await requireMediaMember();
  return attempt(() => moveRankingEntries(me.id, typeOf(slug), entryIds, toIndex, tier, expectedVersion));
}

/** Undo a move on the board (see restoreRankingEntries). */
export async function restoreRankingEntriesAction(slug: string, restores: RestoredEntry[], expectedVersion: number) {
  const me = await requireMediaMember();
  return attempt(() => restoreRankingEntries(me.id, typeOf(slug), restores, expectedVersion));
}

export async function rebuildRankingAction(slug: string) {
  const me = await requireMediaMember();
  return attempt(async () => {
    await rebuildFromTiers(me.id, typeOf(slug));
    refresh(slug);
  });
}

// ---------- Household ownership ----------

/** Mark an item owned (where, and a disc's format) or not owned, for the household. */
export async function setOwnershipAction(slug: string, itemId: string, change: { owned: boolean; ownedOn?: MediaPlatform[]; discFormat?: MediaFormat | null }) {
  const me = await requireMediaMember();
  return attempt(async () => {
    const def = typeOf(slug);
    if (!change || typeof change.owned !== "boolean" || (change.ownedOn !== undefined && !Array.isArray(change.ownedOn))) throw new UserError("Choose owned or not owned");
    await setOwnership(me.householdId, me.id, def, itemId, change);
    refresh(slug);
    return { ownership: (await householdOwnership(me.householdId, [itemId])).get(itemId) ?? null };
  });
}

/** Mark an item wanted (on the person's wish list while the household doesn't own it), or not. */
export async function setWantAction(slug: string, itemId: string, want: boolean) {
  const me = await requireMediaMember();
  return attempt(async () => {
    if (typeof want !== "boolean") throw new UserError("Choose wanted or not");
    await setWant(me.id, typeOf(slug), itemId, want);
    refresh(slug);
  });
}

/**
 * What the details drawer shows beyond the card: the person's tier, rank and want mark, the item's popularity figures,
 * the household's last ownership change, and the media lists the item is on that the person can see.
 */
export async function itemDetailsAction(slug: string, itemId: string) {
  const me = await requireMediaMember();
  return attempt(async () => {
    const def = typeOf(slug);
    const entry = await prisma.mediaRankingEntry.findFirst({ where: { itemId, ranking: { userId: me.id, mediaType: def.type } }, select: { tier: true, position: true, rankingId: true } });
    let rank: number | null = null;
    if (entry && entry.position !== null && (ACTIVE_TIERS as readonly string[]).includes(entry.tier)) {
      rank = 1 + (await prisma.mediaRankingEntry.count({ where: { rankingId: entry.rankingId, tier: { in: [...ACTIVE_TIERS] }, position: { lt: entry.position } } }));
    }
    const lists = await prisma.list.findMany({
      where: { ...visibleListsWhere(me), kind: "MEDIA", archivedAt: null, items: { some: { mediaItemId: itemId } } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
    const [wanted, facts, lastChange] = await Promise.all([
      isWanted(me.id, itemId),
      prisma.mediaItem.findFirst({ where: { id: itemId, type: def.type }, select: { imdbVotes: true, boxOffice: true, originalLanguage: true } }),
      lastOwnershipChange(me.householdId, itemId),
    ]);
    return { tier: entry?.tier ?? null, rank, wanted, facts: facts ?? { imdbVotes: null, boxOffice: null, originalLanguage: null }, lastChange, lists };
  });
}

const MAX_IMPORT_BYTES = 2_000_000;

function checkFile(csvText: string) {
  if (typeof csvText !== "string" || !csvText.trim()) throw new UserError("The file is empty");
  if (csvText.length > MAX_IMPORT_BYTES) throw new UserError("The file is too big (2 MB at most)");
}

/** Preview an ownership file: what would change, row errors, and what isn't in the catalog. Changes nothing. */
export async function previewOwnershipImportAction(slug: string, csvText: string, treatMissingAsNotOwned: boolean) {
  const me = await requireMediaMember();
  return attempt(async () => {
    checkFile(csvText);
    const plan = await planOwnershipImport(me.householdId, typeOf(slug), csvText, Boolean(treatMissingAsNotOwned));
    if (plan.fileError) throw new UserError(plan.fileError);
    return { plan };
  });
}

/** Apply an ownership file, as a fresh preview of it would show. */
export async function applyOwnershipImportAction(slug: string, csvText: string, fileName: string, treatMissingAsNotOwned: boolean) {
  const me = await requireMediaMember();
  return attempt(async () => {
    checkFile(csvText);
    const plan = await applyOwnershipImport(me.householdId, me.id, typeOf(slug), csvText, String(fileName || "ownership.csv"), Boolean(treatMissingAsNotOwned));
    if (plan.fileError) throw new UserError(plan.fileError);
    refresh(slug);
    return { counts: plan.counts };
  });
}
