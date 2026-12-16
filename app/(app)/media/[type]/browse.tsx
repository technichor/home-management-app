import { prisma } from "@/lib/db";
import { pageMediaMember } from "@/lib/media/access";
import { pageMediaType } from "@/lib/media/pageType";
import { parseCatalogQuery } from "@/lib/media/catalogQuery";
import { browsePage, myPlaces, type BrowseView } from "@/lib/media/browse";
import { toMediaCard } from "@/lib/media/items";
import { householdOwnership } from "@/lib/media/ownership";
import BrowseClient from "./BrowseClient";

export type BrowsePageProps = {
  params: Promise<{ type: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * A browsing page (lib/media/browse.ts): one page of the view, searched, filtered and sorted from the address, with
 * the household's ownership and the person's tier and rank of what's shown. `edit` is Edit media → Catalog.
 */
export async function renderBrowse(view: BrowseView, { params, searchParams }: BrowsePageProps, edit = false) {
  const def = await pageMediaType(params);
  const me = await pageMediaMember();
  const query = parseCatalogQuery(await searchParams, def);
  const { total, items } = await browsePage(def, view, query, { userId: me.id, householdId: me.householdId });
  const ids = items.map((i) => i.id);
  const [catalogSize, ownership, places] = await Promise.all([
    prisma.mediaItem.count({ where: { type: def.type, retiredAt: null } }),
    householdOwnership(me.householdId, ids),
    myPlaces(me.id, def, ids),
  ]);
  return (
    <BrowseClient
      type={def.type}
      slug={def.slug}
      view={view}
      edit={edit}
      query={query}
      total={total}
      catalogSize={catalogSize}
      items={items.map(toMediaCard)}
      ownership={Object.fromEntries(ownership)}
      places={places}
    />
  );
}
