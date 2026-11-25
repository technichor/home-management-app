"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Empty, Input, Pagination, Segmented, Select, Table } from "antd";
import type { MediaFormat, MediaType } from "@prisma/client";
import MediaPoster from "@/components/MediaPoster";
import MediaDetailsDrawer from "@/components/MediaDetailsDrawer";
import MediaOwnershipControl from "@/components/MediaOwnershipControl";
import MediaAddToList from "@/components/MediaAddToList";
import { CATALOG_PAGE_SIZE, catalogHref, DECADES, SCORE_FLOORS, type CatalogQuery, type CatalogSort, type TierFilter } from "@/lib/media/catalogQuery";
import { criticLabel, type MediaCard } from "@/lib/media/items";
import type { OwnedFilter, OwnershipView, WhereFilter } from "@/lib/media/ownership";
import { TIER_LABELS } from "@/lib/media/ranking";
import { FORMAT_LABELS, PLATFORM_LABELS, mediaTypeDef } from "@/lib/media/types";

/**
 * The catalog: search and filters (kept in the address), a poster grid or a table with the household's ownership on
 * every item, and an item's details in a drawer.
 */
export default function CatalogClient({
  type,
  slug,
  query,
  total,
  catalogSize,
  items,
  ownership: serverOwnership,
}: {
  type: MediaType;
  slug: string;
  query: CatalogQuery;
  total: number;
  catalogSize: number;
  items: MediaCard[];
  /** The household's ownership of the items shown, by item id (owned ones only). */
  ownership: Record<string, OwnershipView>;
}) {
  const router = useRouter();
  const def = mediaTypeDef(type);
  const [open, setOpen] = useState<MediaCard | null>(null);
  // Changes made here show at once; a fresh page from the server replaces them.
  const [ownership, setOwnership] = useState(serverOwnership);
  const [prev, setPrev] = useState(serverOwnership);
  if (prev !== serverOwnership) {
    setPrev(serverOwnership);
    setOwnership(serverOwnership);
  }
  const owned = (id: string) => ownership[id] ?? null;
  const setOwned = (id: string) => (o: OwnershipView | null) =>
    setOwnership((cur) => {
      const next = { ...cur };
      if (o) next[id] = o;
      else delete next[id];
      return next;
    });
  const base = `/media/${slug}/catalog`;
  const go = (change: Partial<CatalogQuery>) => router.push(catalogHref(base, query, change));

  if (catalogSize === 0) {
    return <Empty style={{ padding: "48px 0" }} description={`The ${def.plural} catalog is empty. A superuser fills it from Admin → Media.`} />;
  }

  const control = (item: MediaCard) => (
    <span className="media-card-actions">
      <MediaOwnershipControl type={type} slug={slug} itemId={item.id} title={item.title} ownership={owned(item.id)} onChange={setOwned(item.id)} />
      <MediaAddToList slug={slug} itemId={item.id} title={item.title} />
    </span>
  );

  return (
    <div className="media-catalog">
      <div className="media-filters">
        <Input.Search
          aria-label={`Search ${def.plural}`}
          placeholder={`Search ${def.plural}`}
          defaultValue={query.q}
          allowClear
          onSearch={(q) => go({ q: q.trim() })}
          className="fill-on-mobile"
          style={{ width: 240 }}
        />
        <Select<TierFilter | "">
          aria-label="My tier"
          value={query.tier ?? ""}
          onChange={(v) => go({ tier: v === "" ? null : v })}
          style={{ width: 150 }}
          options={[
            { value: "", label: "Any tier" },
            ...(["LOVE", "LIKE", "OKAY", "SKIP"] as const).map((t) => ({ value: t, label: TIER_LABELS[t] })),
            { value: "NEW", label: "Not sorted yet" },
          ]}
        />
        <Select<OwnedFilter | "">
          aria-label="Owned"
          value={query.owned ?? ""}
          onChange={(v) => go({ owned: v === "" ? null : v })}
          style={{ width: 150 }}
          options={[
            { value: "", label: "Owned or not" },
            { value: "yes", label: "Owned" },
            { value: "no", label: "Not owned" },
            { value: "upgrades", label: "Upgrades (no 4K disc)" },
          ]}
        />
        <Select<WhereFilter | "">
          aria-label="Where owned"
          value={query.where ?? ""}
          onChange={(v) => go({ where: v === "" ? null : v })}
          style={{ width: 170 }}
          options={[
            { value: "", label: "Owned anywhere" },
            { value: "disc", label: "On disc" },
            { value: "digital", label: "Any digital" },
            ...def.platforms.filter((p) => p !== "DISC").map((p) => ({ value: p, label: PLATFORM_LABELS[p] })),
          ]}
        />
        <Select<MediaFormat | "">
          aria-label="Best format"
          value={query.format ?? ""}
          onChange={(v) => go({ format: v === "" ? null : v })}
          style={{ width: 140 }}
          options={[{ value: "", label: "Any format" }, ...def.formats.map((f) => ({ value: f, label: FORMAT_LABELS[f] }))]}
        />
        <Select<number | "">
          aria-label="Decade"
          value={query.decade ?? ""}
          onChange={(v) => go({ decade: v === "" ? null : v })}
          style={{ width: 130 }}
          options={[{ value: "", label: "Any decade" }, ...DECADES.map((d) => ({ value: d, label: `${d}s` }))]}
        />
        <Select<number | "">
          aria-label="Critic score"
          value={query.score ?? ""}
          onChange={(v) => go({ score: v === "" ? null : v })}
          style={{ width: 150 }}
          options={[{ value: "", label: "Any critic score" }, ...SCORE_FLOORS.map((s) => ({ value: s, label: `Critics ${s}+` }))]}
        />
        <Select<CatalogSort>
          aria-label="Sort by"
          value={query.sort}
          onChange={(sort) => go({ sort })}
          style={{ width: 170 }}
          options={[
            { value: "rank", label: "Most voted first" },
            { value: "score", label: "Best reviewed first" },
            { value: "mine", label: "My rank" },
            { value: "title", label: "By title" },
          ]}
        />
        <Segmented
          aria-label="View"
          value={query.view}
          onChange={(view) => go({ view: view as CatalogQuery["view"], page: query.page })}
          options={[
            { value: "grid", label: "Posters" },
            { value: "table", label: "Table" },
          ]}
        />
      </div>

      <div className="muted" style={{ fontSize: 13 }}>
        {query.sort === "mine" && `Only ${def.plural} in your ranking, in its order. `}
        {total === catalogSize ? `${total.toLocaleString("en-US")} ${def.plural}` : `${total.toLocaleString("en-US")} of ${catalogSize.toLocaleString("en-US")} ${def.plural}`}
      </div>

      {items.length === 0 ? (
        <Empty description={`No ${def.singular} matches these filters.`} />
      ) : query.view === "grid" ? (
        <div className="media-grid">
          {items.map((item) => (
            <div key={item.id} className="media-card">
              <button type="button" className="media-card-open" onClick={() => setOpen(item)}>
                <MediaPoster path={item.posterPath} title={item.title} />
                <span className="media-card-title">{item.title}</span>
                <span className="media-card-meta">{[item.year, criticLabel(item)].filter(Boolean).join(" · ")}</span>
              </button>
              {control(item)}
            </div>
          ))}
        </div>
      ) : (
        <Table<MediaCard>
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={items}
          onRow={(item) => ({ onClick: () => setOpen(item), style: { cursor: "pointer" } })}
          columns={[
            { title: "#", dataIndex: "catalogRank", width: 64, render: (r: number | null) => r ?? "—" },
            { title: "Title", dataIndex: "title" },
            { title: "Year", dataIndex: "year", width: 72 },
            { title: "Critics", width: 130, render: (_, item) => criticLabel(item) ?? "—" },
            { title: "Household", width: 200, render: (_, item) => control(item) },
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

      <MediaDetailsDrawer type={type} slug={slug} item={open} ownership={open ? owned(open.id) : null} onOwnershipChange={(id, o) => setOwned(id)(o)} onClose={() => setOpen(null)} />
    </div>
  );
}
