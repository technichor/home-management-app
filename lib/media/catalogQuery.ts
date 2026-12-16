import type { MediaFormat, Prisma } from "@prisma/client";
import { OWNED_FILTERS, ownershipWhere, type OwnedFilter, type WhereFilter } from "@/lib/media/ownership";
import type { MediaTypeDef } from "@/lib/media/types";

// The catalog screen's search, filters, sort and paging, read from its address (?q=&decade=&score=&tier=&owned=&where=
// &format=&sort=&view=&page=) so a view can be bookmarked and the browser's back button works. Anything that isn't a
// known value is ignored.

export const CATALOG_PAGE_SIZE = 48;
/** My rank (the default): the person's ranking in its order, then everything else by catalog rank. */
export const CATALOG_SORTS = ["mine", "rank", "score", "title"] as const;
/** My tier: one of the tiers, or NEW for not sorted yet. */
export const TIER_FILTERS = ["LOVE", "LIKE", "OKAY", "NOT_FOR_ME", "NOT_SEEN", "NEW"] as const;
export type TierFilter = (typeof TIER_FILTERS)[number];
export const SCORE_FLOORS = [60, 70, 80, 90] as const;
/** The first year of each decade offered (1920s to 2020s). */
export const DECADES = Array.from({ length: 11 }, (_, i) => 1920 + i * 10);

export type CatalogSort = (typeof CATALOG_SORTS)[number];

/** The filters kept in the side pane (search and sort stay on the page). */
export const PANE_FILTERS = ["tier", "owned", "where", "format", "decade", "score"] as const satisfies readonly (keyof CatalogQuery)[];

export type CatalogQuery = {
  q: string;
  decade: number | null;
  score: number | null;
  tier: TierFilter | null;
  owned: OwnedFilter | null;
  where: WhereFilter | null;
  format: MediaFormat | null;
  sort: CatalogSort;
  view: "grid" | "table";
  page: number;
};

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Read the query; `def` says which platforms and formats its type has. */
export function parseCatalogQuery(params: Params, def: Pick<MediaTypeDef, "platforms" | "formats">): CatalogQuery {
  const decade = Number(one(params.decade));
  const score = Number(one(params.score));
  const page = Number(one(params.page));
  const sort = one(params.sort) as CatalogSort;
  const tier = one(params.tier) as TierFilter;
  const owned = one(params.owned) as OwnedFilter;
  const where = one(params.where);
  const format = one(params.format) as MediaFormat;
  return {
    q: one(params.q).trim().slice(0, 100),
    decade: DECADES.includes(decade) ? decade : null,
    score: (SCORE_FLOORS as readonly number[]).includes(score) ? score : null,
    tier: TIER_FILTERS.includes(tier) ? tier : null,
    owned: OWNED_FILTERS.includes(owned) ? owned : null,
    where: where === "disc" || where === "digital" || (def.platforms as readonly string[]).includes(where) ? (where as WhereFilter) : null,
    format: def.formats.includes(format) ? format : null,
    sort: CATALOG_SORTS.includes(sort) ? sort : "mine",
    view: one(params.view) === "table" ? "table" : "grid",
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

/** The query as an address, leaving out defaults; `change` overrides parts of it (a new filter goes back to page 1). */
export function catalogHref(base: string, query: CatalogQuery, change: Partial<CatalogQuery> = {}): string {
  const next = { ...query, page: 1, ...change };
  const params = new URLSearchParams();
  if (next.q) params.set("q", next.q);
  if (next.decade !== null) params.set("decade", String(next.decade));
  if (next.score !== null) params.set("score", String(next.score));
  if (next.tier !== null) params.set("tier", next.tier);
  if (next.owned !== null) params.set("owned", next.owned);
  if (next.where !== null) params.set("where", next.where);
  if (next.format !== null) params.set("format", next.format);
  if (next.sort !== "mine") params.set("sort", next.sort);
  if (next.view !== "grid") params.set("view", next.view);
  if (next.page > 1) params.set("page", String(next.page));
  const s = params.toString();
  return s ? `${base}?${s}` : base;
}

/**
 * Which catalog items the query shows: the type's active (unretired) items matching the search and filters. My tier
 * is the viewer's own ranking; ownership is their household's.
 */
export function catalogWhere(def: MediaTypeDef, query: CatalogQuery, who: { userId: string; householdId: string }): Prisma.MediaItemWhereInput {
  const mine = { ranking: { userId: who.userId, mediaType: def.type } };
  const and: Prisma.MediaItemWhereInput[] = ownershipWhere(def, who.householdId, query);
  if (query.tier === "NEW") and.push({ rankingEntries: { none: { ...mine, tier: { not: "UNSORTED" } } } });
  else if (query.tier) and.push({ rankingEntries: { some: { ...mine, tier: query.tier } } });
  return {
    type: def.type,
    retiredAt: null,
    ...(query.q ? { title: { contains: query.q, mode: "insensitive" as const } } : {}),
    ...(query.decade !== null ? { year: { gte: query.decade, lte: query.decade + 9 } } : {}),
    ...(query.score !== null ? { referenceScore: { gte: query.score } } : {}),
    ...(and.length ? { AND: and } : {}),
  };
}

/** How the catalog's items are ordered (my rank is ordered by the ranking itself, lib/media/browse.ts). */
export function catalogOrderBy(sort: Exclude<CatalogSort, "mine">): Prisma.MediaItemOrderByWithRelationInput[] {
  const byTitle = { title: "asc" as const };
  if (sort === "score") return [{ referenceScore: { sort: "desc", nulls: "last" } }, { catalogRank: { sort: "asc", nulls: "last" } }, byTitle];
  if (sort === "title") return [byTitle, { year: "asc" }];
  return [{ catalogRank: { sort: "asc", nulls: "last" } }, byTitle];
}
