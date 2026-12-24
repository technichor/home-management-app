import type { MediaTier, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { CATALOG_PAGE_SIZE, catalogOrderBy, catalogWhere, type CatalogQuery } from "@/lib/media/catalogQuery";
import { MEDIA_CARD_SELECT, type MediaCard } from "@/lib/media/items";
import { ACTIVE_TIERS, isActiveTier } from "@/lib/media/tiers";
import type { MediaTypeDef } from "@/lib/media/types";

// Media's main page (docs/domains/media.md, Browsing): the person's views of a category, each the catalog narrowed
// down, with the same search, filters and sort.

/**
 * My favorites: what the person has ranked (seen and loved, liked or thought fine). My collection: what the household
 * owns. My wish list: what the household doesn't own that the person loves, likes or has marked wanted. All: everything.
 */
export const BROWSE_VIEWS = ["favorites", "collection", "wishlist", "all"] as const;
export type BrowseView = (typeof BROWSE_VIEWS)[number];

/** The tiers that put an item the household doesn't own on the person's wish list. */
export const WISHED_TIERS = ["LOVE", "LIKE"] as const satisfies readonly MediaTier[];

type Who = { userId: string; householdId: string };

/** What narrows the catalog to the view (nothing for all). */
export function viewWhere(def: MediaTypeDef, view: BrowseView, who: Who): Prisma.MediaItemWhereInput | null {
  const mine = { ranking: { userId: who.userId, mediaType: def.type } };
  const owned = { householdId: who.householdId, status: "OWNED" as const };
  if (view === "favorites") return { rankingEntries: { some: { ...mine, tier: { in: [...ACTIVE_TIERS] } } } };
  if (view === "collection") return { ownerships: { some: owned } };
  if (view === "wishlist") {
    return {
      ownerships: { none: owned },
      OR: [{ wants: { some: { userId: who.userId } } }, { rankingEntries: { some: { ...mine, tier: { in: [...WISHED_TIERS] } } } }],
    };
  }
  return null;
}

/**
 * One page of a view, searched, filtered and sorted. My rank puts the person's ranked items first, in their order,
 * then the rest by catalog rank.
 */
export async function browsePage(def: MediaTypeDef, view: BrowseView, query: CatalogQuery, who: Who): Promise<{ total: number; items: MediaCard[] }> {
  return browseRange(def, view, query, who, (query.page - 1) * CATALOG_PAGE_SIZE, CATALOG_PAGE_SIZE);
}

/** Every item of a view, searched, filtered and sorted the same way (for an export; the page number is ignored). */
export async function browseAll(def: MediaTypeDef, view: BrowseView, query: CatalogQuery, who: Who): Promise<MediaCard[]> {
  return (await browseRange(def, view, query, who, 0, undefined)).items;
}

/** `take` undefined = everything from `skip` on. */
async function browseRange(def: MediaTypeDef, view: BrowseView, query: CatalogQuery, who: Who, skip: number, take: number | undefined) {
  const filters = catalogWhere(def, query, who);
  const narrow = viewWhere(def, view, who);
  const where: Prisma.MediaItemWhereInput = narrow ? { AND: [filters, narrow] } : filters;

  if (query.sort !== "mine") {
    const [total, items] = await Promise.all([
      prisma.mediaItem.count({ where }),
      prisma.mediaItem.findMany({ where, orderBy: catalogOrderBy(query.sort), skip, take, select: MEDIA_CARD_SELECT }),
    ]);
    return { total, items };
  }

  const ranked = { ranking: { userId: who.userId, mediaType: def.type }, tier: { in: [...ACTIVE_TIERS] } };
  const rankedWhere = { ...ranked, item: where };
  const [total, rankedCount] = await Promise.all([prisma.mediaItem.count({ where }), prisma.mediaRankingEntry.count({ where: rankedWhere })]);
  const first =
    skip < rankedCount
      ? (
          await prisma.mediaRankingEntry.findMany({
            where: rankedWhere,
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
            skip,
            take,
            select: { item: { select: MEDIA_CARD_SELECT } },
          })
        ).map((e) => e.item)
      : [];
  const left = take === undefined ? undefined : take - first.length;
  const rest =
    (left === undefined || left > 0) && total > rankedCount
      ? await prisma.mediaItem.findMany({
          where: { AND: [where, { rankingEntries: { none: ranked } }] },
          orderBy: catalogOrderBy("rank"),
          skip: Math.max(0, skip - rankedCount),
          take: left,
          select: MEDIA_CARD_SELECT,
        })
      : [];
  return { total, items: [...first, ...rest] };
}

/** Where the person has put each of these items: its tier, and its place in their ranking (ranked tiers only). */
export type MyPlace = { tier: MediaTier; rank: number | null };

export async function myPlaces(userId: string, def: MediaTypeDef, itemIds: string[]): Promise<Record<string, MyPlace>> {
  if (itemIds.length === 0) return {};
  const entries = await prisma.mediaRankingEntry.findMany({
    where: { ranking: { userId, mediaType: def.type }, itemId: { in: itemIds }, tier: { not: "UNSORTED" } },
    select: { itemId: true, tier: true, position: true },
  });
  // Ranked positions run 0, 1, 2… down the ranking (lib/media/ranking.ts), so a position is the rank less one.
  return Object.fromEntries(entries.map((e) => [e.itemId, { tier: e.tier, rank: isActiveTier(e.tier) && e.position !== null ? e.position + 1 : null }]));
}
