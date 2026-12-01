"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { App, AutoComplete, Button, Dropdown, Empty, InputNumber, Popconfirm, Segmented, Select, Space, type MenuProps } from "antd";
import { DownOutlined, DownloadOutlined, HolderOutlined, MoreOutlined, RightOutlined, SwapOutlined } from "@ant-design/icons";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { MediaType } from "@prisma/client";
import MediaPoster from "@/components/MediaPoster";
import MediaOwnershipBadge from "@/components/MediaOwnershipBadge";
import {
  changeTierSlot,
  dropSlot,
  endSlot,
  moveBlock,
  rankSlot,
  restoreEntries,
  stepSlot,
  tierEdgeSlot,
  without,
  type DropTarget,
  type Slot,
} from "@/lib/media/board";
import { DECADES } from "@/lib/media/catalogQuery";
import { criticLabel } from "@/lib/media/items";
import type { OwnedFilter, Ownership } from "@/lib/media/ownership";
import { ACTIVE_TIERS, TIER_LABELS, UNRANKED_TIERS, type ActiveTier, type AnswerTier } from "@/lib/media/tiers";
import { mediaTypeDef } from "@/lib/media/types";
import { moveRankingEntriesAction, rebuildRankingAction, restoreRankingEntriesAction } from "@/app/(app)/media/actions";
import { saveTopAsListAction } from "@/app/(app)/media/listActions";

/** One movie on the board. `id` is its ranking entry's id (what moves are made of); `itemId` the catalog item's. */
export type BoardRow = {
  id: string;
  itemId: string;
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

const ROW_HEIGHT = 26;
export const DEFAULT_TOP = 100;
const UNDO_KEY = "board-undo";
const FAILED = "Something went wrong, so that move wasn't saved.";

type Line = { kind: "header"; key: string; tier: ActiveTier; count: number; first: number } | { kind: "row"; key: string; row: BoardRow; rank: number };
type Saved = { items: BoardRow[]; version: number };
type MoveResult = { ok: true; version: number } | { ok: false; error: string };

const headerKey = (tier: ActiveTier) => `tier:${tier}`;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * The ranking board: the person's whole ranking in order, as one virtualized list in three collapsible sections (Love
 * it, Like it, It's fine) with rank numbers running on across them. Every move shows at once and is saved straight
 * away (one at a time, in order; a refused one puts the last saved order back), with Undo in a toast:
 * - drag by the handle (several at once when they're picked: click, Shift-click a range, Ctrl/Cmd-click to add), into
 *   another section to change the tier, or onto a collapsed section's header for the top of that tier;
 * - with movies picked, ↑/↓ moves one place, Shift+↑/↓ ten, Home/End to the very top or bottom, and typing a rank then
 *   Enter moves there (as does "Move to #");
 * - each row's menu: top or bottom of its tier, up or down ten, or another tier (Not for me and Haven't seen take it
 *   off the board).
 * Search jumps to a movie; Top N shows the first N, to export or save as a list; Fine-tune opens pairwise comparing.
 */
export default function BoardClient({ type, slug, items: serverItems, version: serverVersion }: { type: MediaType; slug: string; items: BoardRow[]; version: number }) {
  const router = useRouter();
  const { message } = App.useApp();
  const def = mediaTypeDef(type);
  const [items, setItems] = useState(serverItems);
  // A fresh order from the server (after a rebuild, or a reload) replaces the local one (adjusted during render).
  const [prev, setPrev] = useState(serverItems);
  if (prev !== serverItems) {
    setPrev(serverItems);
    setItems(serverItems);
  }
  // The order and version the server last confirmed, which every save starts from and a refused one goes back to.
  const saved = useRef<Saved>({ items: serverItems, version: serverVersion });
  useEffect(() => {
    saved.current = { items: serverItems, version: serverVersion };
  }, [serverItems, serverVersion]);
  const latest = useRef(items);
  useEffect(() => {
    latest.current = items;
  }, [items]);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);

  const [collapsed, setCollapsed] = useState<ActiveTier[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [follow, setFollow] = useState<{ id: string } | null>(null);
  const [typed, setTyped] = useState("");
  const [moveTo, setMoveTo] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [decade, setDecade] = useState<number | "">("");
  const [ownedFilter, setOwnedFilter] = useState<OwnedFilter | "">("");
  const [view, setView] = useState<"all" | "top">("all");
  const [top, setTop] = useState(DEFAULT_TOP);
  const scroller = useRef<HTMLDivElement>(null);

  const filtered = decade !== "" || ownedFilter !== "";
  const canMove = !filtered;

  // The lines shown: each tier's header, then (unless collapsed) its movies that pass the view and filters. Ranks come
  // from the full order, so they run on across sections and stay true in a filtered view.
  const lines = useMemo(() => {
    const ranked = items.map((row, i) => ({ row, rank: i + 1 }));
    const inView = (view === "top" ? ranked.slice(0, top) : ranked).filter(
      ({ row }) => (decade === "" || (row.year !== null && row.year >= decade && row.year <= decade + 9)) && matchesOwned(row.owned, ownedFilter)
    );
    return ACTIVE_TIERS.flatMap((tier): Line[] => {
      const all = ranked.filter((r) => r.row.tier === tier);
      const header: Line = { kind: "header", key: headerKey(tier), tier, count: all.length, first: all[0]?.rank ?? 0 };
      if (collapsed.includes(tier)) return [header];
      return [header, ...inView.filter((r) => r.row.tier === tier).map((r): Line => ({ kind: "row", key: r.row.id, row: r.row, rank: r.rank }))];
    });
  }, [items, view, top, decade, ownedFilter, collapsed]);

  // The virtualizer keeps its own state outside React, so the compiler leaves this component unmemoized; that's expected.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    initialRect: { width: 600, height: 600 },
  });

  // After a move by keys, menu or search, keep the movie in sight.
  useEffect(() => {
    if (!follow) return;
    const index = lines.findIndex((l) => l.key === follow.id);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: "auto" });
  }, [follow, lines, virtualizer]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  /** Show a new order at once, and queue its save; a refused save puts back the last saved order and drops the rest. */
  function commit(next: BoardRow[], send: (version: number) => Promise<MoveResult>) {
    setItems(next);
    const gen = generation.current;
    queue.current = queue.current.then(async () => {
      if (gen !== generation.current) return;
      let result: MoveResult;
      try {
        result = await send(saved.current.version);
      } catch {
        result = { ok: false, error: FAILED };
      }
      if (!result.ok) {
        generation.current += 1;
        setItems(saved.current.items);
        message.destroy(UNDO_KEY);
        message.error(result.error);
        return;
      }
      saved.current = { items: next, version: result.version };
    });
  }

  /** The picked movies a move applies to: the selection when the movie is in it, otherwise just the movie. */
  const blockFor = (id: string) => (selected.includes(id) ? items.filter((r) => selected.includes(r.id)).map((r) => r.id) : [id]);

  /** Offer Undo for a move: the moved movies go back to where they were (and their tiers), from `before`. */
  function offerUndo(text: string, ids: string[], before: BoardRow[]) {
    const back = ids.map((id) => {
      const position = before.findIndex((r) => r.id === id);
      return { entry: before[position], position };
    });
    const undo = () => {
      message.destroy(UNDO_KEY);
      const next = restoreEntries(latest.current, back);
      if (!next) return message.error("That can't be undone now.");
      commit(next, (version) =>
        restoreRankingEntriesAction(
          slug,
          back.map((b) => ({ entryId: b.entry.id, position: b.position, tier: b.entry.tier })),
          version
        ) as Promise<MoveResult>
      );
    };
    message.open({
      key: UNDO_KEY,
      type: "success",
      duration: 8,
      content: (
        <span>
          {text}{" "}
          <Button type="link" size="small" style={{ padding: 0, height: "auto" }} onClick={undo}>
            Undo
          </Button>
        </span>
      ),
    });
  }

  /** Move a block to a slot (nothing happens if it's already there). `reveal` opens its section and keeps it in sight. */
  function move(ids: string[], slot: Slot, reveal: boolean) {
    const next = moveBlock(items, ids, slot.index, slot.tier) as BoardRow[];
    if (next.every((r, i) => r.id === items[i].id && r.tier === items[i].tier)) return;
    commit(next, (version) => moveRankingEntriesAction(slug, ids, slot.index, slot.tier, version) as Promise<MoveResult>);
    const first = next.findIndex((r) => r.id === ids[0]);
    const what = ids.length === 1 ? next[first].title : plural(ids.length, def.singular, def.plural);
    offerUndo(`Moved ${what} to #${first + 1}${slot.tier !== items.find((r) => r.id === ids[0])?.tier ? ` (${TIER_LABELS[slot.tier]})` : ""}.`, ids, items);
    if (reveal) {
      setCollapsed((c) => c.filter((t) => t !== slot.tier));
      setFollow({ id: ids[0] });
    }
  }

  /** Not for me or Haven't seen: off the board (Undo puts it back). */
  function retire(ids: string[], tier: AnswerTier) {
    const next = without(items, ids);
    commit(next, (version) => moveRankingEntriesAction(slug, ids, null, tier, version) as Promise<MoveResult>);
    setSelected((s) => s.filter((id) => !ids.includes(id)));
    const what = ids.length === 1 ? (items.find((r) => r.id === ids[0]) as BoardRow).title : plural(ids.length, def.singular, def.plural);
    offerUndo(`${what}: ${TIER_LABELS[tier]}.`, ids, items);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const id = String(active.id);
    const ids = blockFor(id);
    const overKey = String(over.id);
    const header = ACTIVE_TIERS.find((t) => headerKey(t) === overKey);
    const target: DropTarget = header ? { kind: "header", tier: header, collapsed: collapsed.includes(header) } : { kind: "row", id: overKey };
    const movingDown = lines.findIndex((l) => l.key === id) < lines.findIndex((l) => l.key === overKey);
    const slot = dropSlot(items, ids, target, movingDown);
    if (slot) move(ids, slot, false);
  }

  /** Click picks a movie; Shift-click picks a range; Ctrl/Cmd-click adds or removes one. */
  function pick(id: string, e: MouseEvent) {
    scroller.current?.focus({ preventScroll: true });
    setTyped("");
    setHighlight(null);
    if (e.shiftKey && anchor) {
      const rows = lines.flatMap((l) => (l.kind === "row" ? [l.row.id] : []));
      const [a, b] = [rows.indexOf(anchor), rows.indexOf(id)].sort((x, y) => x - y);
      setSelected(a === -1 ? [id] : rows.slice(a, b + 1));
      return;
    }
    setAnchor(id);
    if (e.ctrlKey || e.metaKey) setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    else setSelected([id]);
  }

  const picked = items.filter((r) => selected.includes(r.id)).map((r) => r.id);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      setTyped("");
      setSelected([]);
      return;
    }
    if (!canMove || picked.length === 0) return;
    let slot: Slot | null = null;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") slot = stepSlot(items, picked, (e.key === "ArrowUp" ? -1 : 1) * (e.shiftKey ? 10 : 1));
    else if (e.key === "Home" || e.key === "End") slot = endSlot(items, picked, e.key === "Home" ? "top" : "bottom");
    else if (/^[0-9]$/.test(e.key)) {
      setTyped((t) => (t + e.key).slice(0, 6));
      e.preventDefault();
      return;
    } else if (e.key === "Backspace") setTyped((t) => t.slice(0, -1));
    else if (e.key === "Enter" && typed) {
      slot = rankSlot(items, picked, Number(typed));
      setTyped("");
    }
    if (!slot) return;
    e.preventDefault();
    move(picked, slot, true);
  }

  function moveToRank() {
    if (!moveTo || picked.length === 0) return;
    move(picked, rankSlot(items, picked, moveTo), true);
    setMoveTo(null);
  }

  /** Jump to a movie from the search: show it (clearing what hides it), pick it and light it up. */
  function jumpTo(id: string) {
    const row = items.find((r) => r.id === id) as BoardRow;
    setSearch("");
    setDecade("");
    setOwnedFilter("");
    if (items.indexOf(row) >= top) setView("all");
    setCollapsed((c) => c.filter((t) => t !== row.tier));
    setSelected([id]);
    setAnchor(id);
    setHighlight(id);
    setFollow({ id });
  }

  function menuFor(row: BoardRow): MenuProps {
    const ids = blockFor(row.id);
    const go = (slot: Slot) => () => move(ids, slot, true);
    const tierItems = [...ACTIVE_TIERS, ...UNRANKED_TIERS].map((t) => ({
      key: `tier-${t}`,
      label: TIER_LABELS[t],
      disabled: t === row.tier,
      onClick: (ACTIVE_TIERS as readonly string[]).includes(t) ? go(changeTierSlot(items, ids, t as ActiveTier)) : () => retire(ids, t),
    }));
    return {
      items: [
        { key: "top", label: `Top of ${TIER_LABELS[row.tier]}`, onClick: go(tierEdgeSlot(items, ids, row.tier, "top")) },
        { key: "bottom", label: `Bottom of ${TIER_LABELS[row.tier]}`, onClick: go(tierEdgeSlot(items, ids, row.tier, "bottom")) },
        { key: "up", label: "Up 10", onClick: go(stepSlot(items, ids, -10)) },
        { key: "down", label: "Down 10", onClick: go(stepSlot(items, ids, 10)) },
        { type: "group", key: "tier", label: "Change tier", children: tierItems },
      ],
    };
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

  if (serverItems.length === 0) {
    return (
      <Empty style={{ padding: "48px 0" }} description={`Your ranking is empty. Sort some ${def.plural} into Love it, Like it or It's fine to start it.`}>
        <Link href={`/media/${slug}/rank/sort`}>
          <Button type="primary">Sort {def.plural}</Button>
        </Link>
      </Empty>
    );
  }

  const q = search.trim().toLowerCase();
  const matches = q ? items.map((r, i) => ({ r, rank: i + 1 })).filter(({ r }) => r.title.toLowerCase().includes(q)).slice(0, 12) : [];

  return (
    <div className="media-ranking">
      <div className="media-filters">
        <AutoComplete
          aria-label={`Find a ${def.singular}`}
          placeholder={`Find a ${def.singular}`}
          value={search}
          onChange={setSearch}
          onSelect={jumpTo}
          options={matches.map(({ r, rank }) => ({ value: r.id, label: `#${rank} ${r.title}${r.year ? ` (${r.year})` : ""}` }))}
          style={{ width: 180 }}
        />
        <Segmented
          aria-label="View"
          value={view}
          onChange={(v) => setView(v as "all" | "top")}
          options={[
            { value: "all", label: `All (${items.length.toLocaleString("en-US")})` },
            { value: "top", label: `Top ${top}` },
          ]}
        />
        {view === "top" && (
          <Space size="small">
            <InputNumber aria-label="How many" min={1} max={items.length} value={top} onChange={(n) => setTop(n ?? DEFAULT_TOP)} style={{ width: 80 }} />
            <Button size="small" icon={<DownloadOutlined />} href={`/media/${slug}/rank/export?top=${top}`}>
              Export top {top}
            </Button>
            <Button size="small" onClick={saveAsList}>
              Save as list
            </Button>
          </Space>
        )}
        <Select<number | "">
          aria-label="Decade"
          value={decade}
          onChange={setDecade}
          style={{ width: 128 }}
          options={[{ value: "", label: "Any decade" }, ...DECADES.map((d) => ({ value: d, label: `${d}s` }))]}
        />
        <Select<OwnedFilter | "">
          aria-label="Owned"
          value={ownedFilter}
          onChange={setOwnedFilter}
          style={{ width: 160 }}
          options={[
            { value: "", label: "Owned or not" },
            { value: "yes", label: "Owned" },
            { value: "no", label: "Not owned" },
            { value: "upgrades", label: "Upgrades (no 4K disc)" },
          ]}
        />
        <Link href={`/media/${slug}/rank/compare`}>
          <Button size="small" icon={<SwapOutlined />}>
            Fine-tune
          </Button>
        </Link>
        <Popconfirm
          title="Rebuild your order from tiers?"
          description="Puts each tier back in critic-score order, best reviewed first. Your moves and comparisons within each tier are lost."
          okText="Rebuild"
          onConfirm={rebuild}
        >
          <Button size="small">Rebuild from scores</Button>
        </Popconfirm>
      </div>

      <div className="media-board-status muted">
        {filtered ? (
          `Showing ${plural(lines.filter((l) => l.kind === "row").length, def.singular, def.plural)}. Clear the filters to move them.`
        ) : picked.length > 0 ? (
          <Space size="small" wrap>
            <span>{picked.length === 1 ? `${(items.find((r) => r.id === picked[0]) as BoardRow).title} picked` : `${plural(picked.length, def.singular, def.plural)} picked`}.</span>
            <InputNumber size="small" aria-label="Move to rank" placeholder="Move to #" min={1} max={items.length} value={moveTo} onChange={setMoveTo} onPressEnter={moveToRank} style={{ width: 110 }} />
            <Button size="small" disabled={!moveTo} onClick={moveToRank}>
              Move
            </Button>
            <span>{typed ? `Move to #${typed}, then Enter` : "↑/↓ moves one, Shift+↑/↓ ten, Home/End, or type a rank and Enter."}</span>
          </Space>
        ) : (
          "Drag by the handle, or pick a movie (Shift or Ctrl/Cmd for several) and use the keys or its menu."
        )}
      </div>

      <div ref={scroller} className="media-ranking-scroll media-board" role="listbox" aria-label="My ranking" aria-multiselectable tabIndex={0} onKeyDown={onKeyDown}>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={lines.map((l) => l.key)} strategy={verticalListSortingStrategy}>
            <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
              {virtualizer.getVirtualItems().map((v) => {
                const line = lines[v.index];
                return line.kind === "header" ? (
                  <Header
                    key={line.key}
                    line={line}
                    start={v.start}
                    collapsed={collapsed.includes(line.tier)}
                    onToggle={() => setCollapsed((c) => (c.includes(line.tier) ? c.filter((t) => t !== line.tier) : [...c, line.tier]))}
                  />
                ) : (
                  <Row
                    key={line.key}
                    row={line.row}
                    rank={line.rank}
                    start={v.start}
                    movable={canMove}
                    selected={selected.includes(line.row.id)}
                    highlighted={highlight === line.row.id}
                    onPick={(e) => pick(line.row.id, e)}
                    menu={menuFor(line.row)}
                  />
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      </div>
    </div>
  );
}

/** A tier's header: its name, size and first rank; click to collapse. Movies dropped on it join that tier. */
function Header({ line, start, collapsed, onToggle }: { line: Extract<Line, { kind: "header" }>; start: number; collapsed: boolean; onToggle: () => void }) {
  const { setNodeRef } = useSortable({ id: line.key, disabled: { draggable: true, droppable: false } });
  return (
    <div ref={setNodeRef} className="media-ranking-row media-board-header" style={{ height: ROW_HEIGHT, top: start }}>
      <button type="button" className="media-board-toggle" aria-expanded={!collapsed} onClick={onToggle}>
        {collapsed ? <RightOutlined /> : <DownOutlined />} {TIER_LABELS[line.tier]} ({line.count.toLocaleString("en-US")})
      </button>
      {line.count > 0 && (
        <span className="muted">
          #{line.first}–{line.first + line.count - 1}
        </span>
      )}
    </div>
  );
}

function Row({
  row,
  rank,
  start,
  movable,
  selected,
  highlighted,
  onPick,
  menu,
}: {
  row: BoardRow;
  rank: number;
  start: number;
  movable: boolean;
  selected: boolean;
  highlighted: boolean;
  onPick: (e: MouseEvent) => void;
  menu: MenuProps;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.id, disabled: !movable });
  return (
    <div
      ref={setNodeRef}
      className="media-ranking-row"
      role="option"
      aria-selected={selected}
      aria-label={`#${rank} ${row.title}`}
      data-dragging={isDragging || undefined}
      data-highlight={highlighted || undefined}
      onClick={onPick}
      // Placed with `top`, not a transform: dnd-kit measures rows without their transform, and uses it for the drag itself.
      style={{ height: ROW_HEIGHT, top: start, transform: CSS.Translate.toString(transform), transition }}
    >
      {movable && (
        <button type="button" className="media-ranking-handle" aria-label={`Drag ${row.title}`} {...attributes} {...listeners} tabIndex={-1}>
          <HolderOutlined />
        </button>
      )}
      <span className="media-ranking-rank">{rank}</span>
      <MediaPoster path={row.posterPath} title={row.title} width={16} />
      <span className="media-ranking-title">
        {row.title}
        <span className="muted"> {[row.year, criticLabel(row)].filter(Boolean).join(" · ")}</span>
      </span>
      <MediaOwnershipBadge ownership={row.owned} />
      {movable && (
        <Dropdown menu={menu} trigger={["click"]}>
          <Button type="text" size="small" icon={<MoreOutlined />} aria-label={`Move ${row.title}`} onClick={(e) => e.stopPropagation()} />
        </Dropdown>
      )}
    </div>
  );
}
