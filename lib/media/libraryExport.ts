import { prisma } from "@/lib/db";
import { browseAll, WISHED_TIERS, type BrowseView } from "@/lib/media/browse";
import type { CatalogQuery } from "@/lib/media/catalogQuery";
import type { LibraryRow } from "@/lib/media/csv";
import { householdOwnership } from "@/lib/media/ownership";
import { isActiveTier } from "@/lib/media/tiers";
import type { MediaTypeDef } from "@/lib/media/types";

/**
 * A view as the library export (format 3, docs/domains/media.md): every item it shows (all pages), in its order, with
 * the person's tier, rank, rating and want mark, the household's ownership, and the item's scores and popularity.
 */
export async function libraryRows(def: MediaTypeDef, view: BrowseView, query: CatalogQuery, who: { userId: string; householdId: string }): Promise<LibraryRow[]> {
  const items = await browseAll(def, view, query, who);
  const ids = items.map((i) => i.id);
  if (ids.length === 0) return [];
  const [entries, wants, ownership, extras] = await Promise.all([
    prisma.mediaRankingEntry.findMany({
      where: { ranking: { userId: who.userId, mediaType: def.type }, itemId: { in: ids } },
      select: { itemId: true, tier: true, position: true, rating: true, comparisonCount: true },
    }),
    prisma.mediaWant.findMany({ where: { userId: who.userId, itemId: { in: ids } }, select: { itemId: true } }),
    householdOwnership(who.householdId, ids),
    prisma.mediaItem.findMany({ where: { id: { in: ids } }, select: { id: true, imdbVotes: true, boxOffice: true, originalLanguage: true } }),
  ]);
  const entryOf = new Map(entries.map((e) => [e.itemId, e]));
  const wanted = new Set(wants.map((w) => w.itemId));
  const extraOf = new Map(extras.map((x) => [x.id, x]));

  return items.map((item) => {
    const entry = entryOf.get(item.id);
    // Ranked positions run 0, 1, 2… (lib/media/ranking.ts); only ranked tiers have a rank, rating and comparisons.
    const ranked = entry && isActiveTier(entry.tier) && entry.position !== null ? entry : null;
    const o = ownership.get(item.id);
    const extra = extraOf.get(item.id);
    const tier = entry?.tier ?? null;
    return {
      rank: ranked ? ranked.position! + 1 : null,
      tmdbId: item.tmdbId,
      imdbId: item.imdbId,
      title: item.title,
      year: item.year,
      tier,
      rating: ranked ? ranked.rating : null,
      comparisons: ranked ? ranked.comparisonCount : null,
      owned: o ? { ownedOn: o.ownedOn, bestFormat: o.bestFormat } : null,
      rtCriticScore: item.rtCriticScore,
      wanted: wanted.has(item.id),
      onWishList: !o && (wanted.has(item.id) || (WISHED_TIERS as readonly string[]).includes(tier ?? "")),
      metascore: item.metascore,
      imdbRating: item.imdbRating,
      imdbVotes: extra?.imdbVotes ?? null,
      boxOffice: extra?.boxOffice ?? null,
      originalLanguage: extra?.originalLanguage ?? null,
      catalogRank: item.catalogRank,
      genres: item.genres,
      runtimeMin: item.runtimeMin,
    };
  });
}
