"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge, Button, Drawer, Empty, Input, Pagination, Segmented, Select, Table } from "antd";
import { AppstoreOutlined, CheckOutlined, DownloadOutlined, FilterOutlined, UnorderedListOutlined } from "@ant-design/icons";
import type { MediaFormat, MediaType } from "@prisma/client";
import MediaPoster from "@/components/MediaPoster";
import MediaDetailsDrawer from "@/components/MediaDetailsDrawer";
import MediaOwnershipControl from "@/components/MediaOwnershipControl";
import MediaAddToList from "@/components/MediaAddToList";
import type { BrowseView, MyPlace } from "@/lib/media/browse";
import { CATALOG_PAGE_SIZE, catalogHref, DECADES, PANE_FILTERS, SCORE_FLOORS, type CatalogQuery, type CatalogSort, type TierFilter } from "@/lib/media/catalogQuery";
import { criticLabel, type MediaCard } from "@/lib/media/items";
import { ownershipLabel, shortOwnership, type OwnedFilter, type OwnershipView, type WhereFilter } from "@/lib/media/ownership";
import { ANSWER_TIERS, TIER_LABELS } from "@/lib/media/tiers";
import { FORMAT_LABELS, PLATFORM_LABELS, mediaTypeDef } from "@/lib/media/types";

const NO_FILTERS = Object.fromEntries(PANE_FILTERS.map((f) => [f, null])) as Partial<CatalogQuery>;

/**
 * Browsing a category: one of the person's views (or, in Edit media, the whole catalog with an ownership control on
 * every item). Search and sort sit on the page and the other filters in a side pane, all kept in the address. Each item
 * opens its details, where the person changes their tier, their want mark and the household's ownership (each change
 * refreshes the page, so the views stay true).
 */
export default function BrowseClient({
  type,
  slug,
  view,
  edit = false,
  query,
  total,
  catalogSize,
  items,
  ownership: serverOwnership,
  places,
}: {
  type: MediaType;
  slug: string;
  view: BrowseView;
  /** Edit media → Catalog: every item gets an ownership control and a list button. */
  edit?: boolean;
  query: CatalogQuery;
  total: number;
  catalogSize: number;
  items: MediaCard[];
  /** The household's ownership of the items shown, by item id (owned ones only). */
  ownership: Record<string, OwnershipView>;
  /** The person's tier and rank of the items shown, by item id (only those they've sorted). */
  places: Record<string, MyPlace>;
}) {
  const router = useRouter();
  const def = mediaTypeDef(type);
  const [open, setOpen] = useState<MediaCard | null>(null);
  // The open item's ownership, kept apart from the page's: every change refreshes the page (the actions revalidate it),
  // and the item may then leave the view while its details are still open.
  const [openOwnership, setOpenOwnership] = useState<OwnershipView | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Changes made here show at once; a fresh page from the server replaces them.
  const [ownership, setOwnership] = useState(serverOwnership);
  const [prev, setPrev] = useState(serverOwnership);
  if (prev !== serverOwnership) {
    setPrev(serverOwnership);
    setOwnership(serverOwnership);
  }
  const owned = (id: string) => ownership[id] ?? null;
  const show = (item: MediaCard) => {
    setOpen(item);
    setOpenOwnership(owned(item.id));
  };
  const setOwned = (id: string) => (o: OwnershipView | null) =>
    setOwnership((cur) => {
      const next = { ...cur };
      if (o) next[id] = o;
      else delete next[id];
      return next;
    });
  const base = edit ? `/media/${slug}/catalog` : `/media/${slug}/${view}`;
  const go = (change: Partial<CatalogQuery>) => router.push(catalogHref(base, query, change));
  // The export is the view as shown (search, filters, sort; every page, whichever is on screen).
  const exportQuery = catalogHref("", query, { view: "grid" }).slice(1);
  const exportHref = `/media/${slug}/export?view=${view}${exportQuery ? `&${exportQuery}` : ""}`;
  // Search looks through every item, whichever view it starts from.
  const search = (q: string) => (q && !edit && view !== "all" ? router.push(catalogHref(`/media/${slug}/all`, query, { q })) : go({ q }));
  const filterCount = PANE_FILTERS.filter((f) => query[f] !== null).length;

  if (catalogSize === 0) {
    return <Empty style={{ padding: "48px 0" }} description={`The ${def.plural} catalog is empty. A superuser fills it from Admin → Media.`} />;
  }

  const control = (item: MediaCard) => (
    <span className="media-card-actions">
      <MediaOwnershipControl type={type} slug={slug} itemId={item.id} title={item.title} ownership={owned(item.id)} onChange={setOwned(item.id)} compact />
      <MediaAddToList slug={slug} itemId={item.id} title={item.title} />
    </span>
  );
  const ownedBadge = (item: MediaCard) => {
    const o = owned(item.id);
    return o ? (
      <span className="media-card-owned" aria-label={`Owned: ${ownershipLabel(o)}`} title={ownershipLabel(o)}>
        <CheckOutlined /> {shortOwnership(o)}
      </span>
    ) : null;
  };
  const rankOf = (item: MediaCard) => places[item.id]?.rank ?? null;

  const Plural = def.plural[0].toUpperCase() + def.plural.slice(1);
  const emptyView: Record<Exclude<BrowseView, "all">, React.ReactNode> = {
    favorites: (
      <>
        You haven&apos;t ranked any {def.plural} yet. <Link href={`/media/${slug}/rank/sort`}>Sort some</Link> to start your favorites.
      </>
    ),
    collection: `The household doesn't own any ${def.plural} yet. Mark one owned from its details, or import a file in Edit media → Import/Export.`,
    wishlist: `Your wish list is empty. ${Plural} you love or like that the household doesn't own show here, and any you mark "Want it".`,
  };
  const empty = <Empty description={filterCount > 0 || query.q !== "" || view === "all" ? `No ${def.singular} matches these filters.` : emptyView[view]} />;

  return (
    <div className="media-catalog">
      <div className="media-filters">
        <Input.Search
          aria-label={`Search ${def.plural}`}
          placeholder={edit || view === "all" ? `Search ${def.plural}` : `Search all ${def.plural}`}
          defaultValue={query.q}
          allowClear
          onSearch={(q) => search(q.trim())}
          className="fill-on-mobile"
          style={{ width: 260 }}
        />
        <Select<CatalogSort>
          aria-label="Sort by"
          value={query.sort}
          onChange={(sort) => go({ sort })}
          style={{ width: 180 }}
          options={[
            { value: "mine", label: "My rank" },
            { value: "rank", label: "Most popular first" },
            { value: "score", label: "Best reviewed first" },
            { value: "title", label: "By title" },
          ]}
        />
        <Badge count={filterCount} size="small">
          <Button icon={<FilterOutlined />} onClick={() => setFiltersOpen(true)}>
            Filters
          </Button>
        </Badge>
        <Segmented
          aria-label="View"
          value={query.view}
          onChange={(v) => go({ view: v as CatalogQuery["view"], page: query.page })}
          options={[
            { value: "grid", label: "Posters", icon: <AppstoreOutlined /> },
            { value: "table", label: "Table", icon: <UnorderedListOutlined /> },
          ]}
        />
        <Button icon={<DownloadOutlined />} href={exportHref} title={`Download these ${total.toLocaleString("en-US")} ${def.plural} as a CSV`}>
          Export
        </Button>
      </div>

      <div className="muted" style={{ fontSize: 13 }}>
        {view === "all" && total !== catalogSize
          ? `${total.toLocaleString("en-US")} of ${catalogSize.toLocaleString("en-US")} ${def.plural}`
          : `${total.toLocaleString("en-US")} ${total === 1 ? def.singular : def.plural}`}
        {query.q && ` matching “${query.q}”`}
      </div>

      {items.length === 0 ? (
        empty
      ) : query.view === "grid" ? (
        <div className="media-grid">
          {items.map((item) => (
            <div key={item.id} className="media-card">
              <button type="button" className="media-card-open" onClick={() => show(item)}>
                <MediaPoster path={item.posterPath} title={item.title} />
                <span className="media-card-title">{item.title}</span>
                <span className="media-card-meta">{[item.year, criticLabel(item)].filter(Boolean).join(" · ")}</span>
                {/* After the title, so it leads the button's name; drawn over the poster's top corners. */}
                {rankOf(item) !== null && (
                  <span className="media-card-rank" aria-label={`My #${rankOf(item)}`}>
                    #{rankOf(item)}
                  </span>
                )}
                {!edit && ownedBadge(item)}
              </button>
              {edit && control(item)}
            </div>
          ))}
        </div>
      ) : (
        <Table<MediaCard>
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={items}
          onRow={(item) => ({ onClick: () => show(item), style: { cursor: "pointer" } })}
          columns={[
            { title: "Mine", width: 64, render: (_, item) => (rankOf(item) !== null ? `#${rankOf(item)}` : "—") },
            { title: "Title", dataIndex: "title" },
            { title: "Year", dataIndex: "year", width: 72 },
            { title: "Critics", width: 130, render: (_, item) => criticLabel(item) ?? "—" },
            { title: "Household", width: edit ? 160 : 220, render: (_, item) => (edit ? control(item) : owned(item.id) ? ownershipLabel(owned(item.id)!) : "—") },
          ]}
        />
      )}

      {total > CATALOG_PAGE_SIZE && (
        <Pagination
          current={query.page}
          pageSize={CATALOG_PAGE_SIZE}
          total={total}
          showSizeChanger={false}
          onChange={(page) => go({ page })}
          style={{ alignSelf: "center" }}
        />
      )}

      <Drawer
        title="Filters"
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        size="default"
        extra={
          filterCount > 0 && (
            <Button size="small" onClick={() => go(NO_FILTERS)}>
              Clear filters
            </Button>
          )
        }
      >
        <div className="media-filter-pane">
          <label>
            My tier
            <Select<TierFilter | "">
              aria-label="My tier"
              value={query.tier ?? ""}
              onChange={(v) => go({ tier: v === "" ? null : v })}
              options={[{ value: "", label: "Any tier" }, ...ANSWER_TIERS.map((t) => ({ value: t, label: TIER_LABELS[t] })), { value: "NEW", label: "Not sorted yet" }]}
            />
          </label>
          <label>
            Owned
            <Select<OwnedFilter | "">
              aria-label="Owned"
              value={query.owned ?? ""}
              onChange={(v) => go({ owned: v === "" ? null : v })}
              options={[
                { value: "", label: "Owned or not" },
                { value: "yes", label: "Owned" },
                { value: "no", label: "Not owned" },
                { value: "upgrades", label: "Upgrades (no 4K disc)" },
              ]}
            />
          </label>
          <label>
            Where owned
            <Select<WhereFilter | "">
              aria-label="Where owned"
              value={query.where ?? ""}
              onChange={(v) => go({ where: v === "" ? null : v })}
              options={[
                { value: "", label: "Owned anywhere" },
                { value: "disc", label: "On disc" },
                { value: "digital", label: "Any digital" },
                ...def.platforms.filter((p) => p !== "DISC").map((p) => ({ value: p, label: PLATFORM_LABELS[p] })),
              ]}
            />
          </label>
          <label>
            Best format
            <Select<MediaFormat | "">
              aria-label="Best format"
              value={query.format ?? ""}
              onChange={(v) => go({ format: v === "" ? null : v })}
              options={[{ value: "", label: "Any format" }, ...def.formats.map((f) => ({ value: f, label: FORMAT_LABELS[f] }))]}
            />
          </label>
          <label>
            Decade
            <Select<number | "">
              aria-label="Decade"
              value={query.decade ?? ""}
              onChange={(v) => go({ decade: v === "" ? null : v })}
              options={[{ value: "", label: "Any decade" }, ...DECADES.map((d) => ({ value: d, label: `${d}s` }))]}
            />
          </label>
          <label>
            Critic score
            <Select<number | "">
              aria-label="Critic score"
              value={query.score ?? ""}
              onChange={(v) => go({ score: v === "" ? null : v })}
              options={[{ value: "", label: "Any critic score" }, ...SCORE_FLOORS.map((s) => ({ value: s, label: `Critics ${s}+` }))]}
            />
          </label>
        </div>
      </Drawer>

      <MediaDetailsDrawer
        type={type}
        slug={slug}
        item={open}
        ownership={openOwnership}
        onOwnershipChange={(id, o) => {
          setOwned(id)(o);
          setOpenOwnership(o);
        }}
        onClose={() => setOpen(null)}
      />
    </div>
  );
}
