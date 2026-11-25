import { prisma } from "@/lib/db";
import { pageMediaMember } from "@/lib/media/access";
import { pageMediaType } from "@/lib/media/pageType";
import { CATALOG_PAGE_SIZE, catalogOrderBy, catalogWhere, parseCatalogQuery } from "@/lib/media/catalogQuery";
import { MEDIA_CARD_SELECT, toMediaCard } from "@/lib/media/items";
import { householdOwnership } from "@/lib/media/ownership";
import { ACTIVE_TIERS } from "@/lib/media/ranking";
import CatalogClient from "./CatalogClient";

/**
 * The category's catalog: search, filters and sort from the address, one page of results at a time, with the
 * household's ownership. Sorting by my rank shows only what's in the person's ranking, in its order.
 */
export default async function MediaCatalogPage({
  params,
  searchParams,
}: {
  params: Promise<{ type: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const def = await pageMediaType(params);
  const me = await pageMediaMember();
  const query = parseCatalogQuery(await searchParams, def);
  const where = catalogWhere(def, query, { userId: me.id, householdId: me.householdId });
  const skip = (query.page - 1) * CATALOG_PAGE_SIZE;

  let total: number;
  let items;
  if (query.sort === "mine") {
    const entries = { ranking: { userId: me.id, mediaType: def.type }, tier: { in: [...ACTIVE_TIERS] }, item: where };
    [total, items] = await Promise.all([
      prisma.mediaRankingEntry.count({ where: entries }),
      prisma.mediaRankingEntry
        .findMany({ where: entries, orderBy: [{ position: "asc" }, { createdAt: "asc" }], skip, take: CATALOG_PAGE_SIZE, select: { item: { select: MEDIA_CARD_SELECT } } })
        .then((rows) => rows.map((r) => r.item)),
    ]);
  } else {
    [total, items] = await Promise.all([
      prisma.mediaItem.count({ where }),
      prisma.mediaItem.findMany({ where, orderBy: catalogOrderBy(query.sort), skip, take: CATALOG_PAGE_SIZE, select: MEDIA_CARD_SELECT }),
    ]);
  }
  const [catalogSize, ownership] = await Promise.all([
    prisma.mediaItem.count({ where: { type: def.type, retiredAt: null } }),
    householdOwnership(me.householdId, items.map((i) => i.id)),
  ]);
  return (
    <CatalogClient
      type={def.type}
      slug={def.slug}
      query={query}
      total={total}
      catalogSize={catalogSize}
      items={items.map(toMediaCard)}
      ownership={Object.fromEntries(ownership)}
    />
  );
}
