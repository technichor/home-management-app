"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { App, Button, Empty, InputNumber, Popconfirm, Segmented, Select, Space, Tag } from "antd";
import { DownloadOutlined, HolderOutlined } from "@ant-design/icons";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { MediaType } from "@prisma/client";
import MediaPoster from "@/components/MediaPoster";
import MediaOwnershipBadge from "@/components/MediaOwnershipBadge";
import { DECADES } from "@/lib/media/catalogQuery";
import { criticLabel } from "@/lib/media/items";
import type { OwnedFilter, Ownership } from "@/lib/media/ownership";
import { ACTIVE_TIERS, TIER_LABELS, type ActiveTier } from "@/lib/media/ranking";
import { mediaTypeDef } from "@/lib/media/types";
import { rebuildRankingAction, reorderRankingAction } from "@/app/(app)/media/actions";
import { saveTopAsListAction } from "@/app/(app)/media/listActions";

export type RankingRow = {
  id: string;
  title: string;
  year: number | null;
  posterPath: string | null;
  tier: ActiveTier;
  rtCriticScore: number | null;
  metascore: number | null;
  imdbRating: number | null;
  owned: Ownership | null;
};

/** The household-ownership filter: owned, not owned, or owned without a 4K disc. */
export function matchesOwned(owned: Ownership | null, filter: OwnedFilter | ""): boolean {
  if (filter === "yes") return owned !== null;
  if (filter === "no") return owned === null;
  if (filter === "upgrades") return owned !== null && owned.bestFormat !== "UHD_BLURAY";
  return true;
}

const ROW_HEIGHT = 68;
export const DEFAULT_TOP = 100;

/**
 * My ranking: the person's active ranking in order, as a virtualized list (it can be thousands long). Drag to move
 * (with no filter on: the whole order is saved, and ratings follow it); filter by tier and decade; jump to a rank; and
 * a Top N view, always current, to export.
 */
export default function RankingListClient({ type, slug, items: serverItems }: { type: MediaType; slug: string; items: RankingRow[] }) {
  const router = useRouter();
  const { message } = App.useApp();
  const def = mediaTypeDef(type);
  const [items, setItems] = useState(serverItems);
  // A fresh order from the server (after a rebuild, or another tab's change) replaces the local one (adjusted during
  // render, not in an effect).
  const [prev, setPrev] = useState(serverItems);
  if (prev !== serverItems) {
    setPrev(serverItems);
    setItems(serverItems);
  }
  const [tier, setTier] = useState<ActiveTier | "">("");
  const [decade, setDecade] = useState<number | "">("");
  const [ownedFilter, setOwnedFilter] = useState<OwnedFilter | "">("");
  const [view, setView] = useState<"all" | "top">("all");
  const [top, setTop] = useState(DEFAULT_TOP);
  const [jump, setJump] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // Ranks come from the full order, so a filtered view still shows each item's real rank.
  const shown = useMemo(() => {
    const ranked = items.map((item, i) => ({ item, rank: i + 1 }));
    const inView = view === "top" ? ranked.slice(0, top) : ranked;
    return inView.filter(
      ({ item }) =>
        (!tier || item.tier === tier) &&
        (decade === "" || (item.year !== null && item.year >= decade && item.year <= decade + 9)) &&
        matchesOwned(item.owned, ownedFilter)
    );
  }, [items, tier, decade, ownedFilter, view, top]);
  const filtered = tier !== "" || decade !== "" || ownedFilter !== "";

  // The virtualizer keeps its own state outside React, so the compiler leaves this component unmemoized; that's expected.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 600, height: 600 },
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  async function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const before = items;
    const next = arrayMove(items, items.findIndex((i) => i.id === active.id), items.findIndex((i) => i.id === over.id));
    setItems(next);
    const result = await reorderRankingAction(slug, next.map((i) => i.id));
    if (!result.ok) {
      setItems(before);
      message.error(result.error);
    }
  }

  /** Save the top N as a new list (a snapshot, in its own order), named for when it was made, and open it. */
  async function saveAsList() {
    const name = `My top ${top} (${new Date().toLocaleDateString("en-US", { month: "short", year: "numeric" })})`;
    const result = await saveTopAsListAction(slug, top, name);
    if (!result.ok) return message.error(result.error);
    router.push(`/lists/${result.id}`);
  }

  async function rebuild() {
    const result = await rebuildRankingAction(slug);
    if (!result.ok) return message.error(result.error);
    message.success("Your ranking is back in tier and critic-score order.");
    router.refresh();
  }

  function goTo(rank: number | null) {
    if (!rank) return;
    const index = shown.findIndex((s) => s.rank >= rank);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: "start" });
  }

  if (serverItems.length === 0) {
    return <Empty style={{ padding: "48px 0" }} description={`Your ranking is empty. Sort some ${def.plural} into Love it, Like it or It's fine to start it.`} />;
  }

  return (
    <div className="media-ranking">
      <div className="media-filters">
        <Segmented
          aria-label="View"
          value={view}
          onChange={(v) => setView(v as "all" | "top")}
          options={[
            { value: "all", label: `All (${items.length.toLocaleString("en-US")})` },
            { value: "top", label: "Top N" },
          ]}
        />
        {view === "top" && (
          <Space>
            <InputNumber aria-label="How many" min={1} max={items.length} value={top} onChange={(n) => setTop(n ?? DEFAULT_TOP)} style={{ width: 90 }} />
            <Button size="small" icon={<DownloadOutlined />} href={`/media/${slug}/rank/export?top=${top}`}>
              Export top {top}
            </Button>
            <Button size="small" onClick={saveAsList}>
              Save as list
            </Button>
          </Space>
        )}
        <Select<ActiveTier | "">
          aria-label="Tier"
          value={tier}
          onChange={setTier}
          style={{ width: 130 }}
          options={[{ value: "", label: "Every tier" }, ...ACTIVE_TIERS.map((t) => ({ value: t, label: TIER_LABELS[t] }))]}
        />
        <Select<number | "">
          aria-label="Decade"
          value={decade}
          onChange={setDecade}
          style={{ width: 130 }}
          options={[{ value: "", label: "Any decade" }, ...DECADES.map((d) => ({ value: d, label: `${d}s` }))]}
        />
        <Select<OwnedFilter | "">
          aria-label="Owned"
          value={ownedFilter}
          onChange={setOwnedFilter}
          style={{ width: 170 }}
          options={[
            { value: "", label: "Owned or not" },
            { value: "yes", label: "Owned" },
            { value: "no", label: "Not owned" },
            { value: "upgrades", label: "Upgrades (no 4K disc)" },
          ]}
        />
        <InputNumber aria-label="Jump to rank" placeholder="Jump to #" min={1} max={items.length} value={jump} onChange={setJump} onPressEnter={() => goTo(jump)} style={{ width: 120 }} />
        <Popconfirm
          title="Rebuild your order from tiers?"
          description="Puts everything back in Love it, Like it, It's fine order, best reviewed first within each. Your comparisons' effect on the order is lost."
          okText="Rebuild"
          onConfirm={rebuild}
        >
          <Button size="small">Rebuild order from tiers</Button>
        </Popconfirm>
      </div>

      {filtered && <div className="muted">Showing {shown.length.toLocaleString("en-US")}. Clear the filters to drag.</div>}

      {shown.length === 0 ? (
        <Empty description="Nothing matches these filters." />
      ) : (
        <div ref={scroller} className="media-ranking-scroll" aria-label="My ranking">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={shown.map((s) => s.item.id)} strategy={verticalListSortingStrategy}>
              <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
                {virtualizer.getVirtualItems().map((v) => {
                  const { item, rank } = shown[v.index];
                  return <Row key={item.id} item={item} rank={rank} start={v.start} draggable={!filtered} />;
                })}
              </div>
            </SortableContext>
          </DndContext>
        </div>
      )}
    </div>
  );
}

function Row({ item, rank, start, draggable }: { item: RankingRow; rank: number; start: number; draggable: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !draggable });
  return (
    <div
      ref={setNodeRef}
      className="media-ranking-row"
      data-dragging={isDragging || undefined}
      // Placed with `top`, not a transform: dnd-kit measures rows without their transform, and uses it for the drag itself.
      style={{ height: ROW_HEIGHT, top: start, transform: CSS.Translate.toString(transform), transition }}
    >
      {draggable && (
        <button type="button" className="media-ranking-handle" aria-label={`Drag ${item.title}`} {...attributes} {...listeners}>
          <HolderOutlined />
        </button>
      )}
      <span className="media-ranking-rank">{rank}</span>
      <MediaPoster path={item.posterPath} title={item.title} width={40} />
      <span className="media-ranking-title">
        {item.title}
        <span className="muted"> {[item.year, criticLabel(item)].filter(Boolean).join(" · ")}</span>
      </span>
      <MediaOwnershipBadge ownership={item.owned} />
      <Tag className="media-ranking-tier">{TIER_LABELS[item.tier]}</Tag>
    </div>
  );
}
