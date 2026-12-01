import { ACTIVE_TIERS, tierIndex, type ActiveTier } from "@/lib/media/tiers";

// The ranking board's moves (docs/domains/media.md, Ranking board), as pure functions over the order, so the browser
// (moving at once, before the save) and the server (checking and saving) compute exactly the same result. An order is
// the active entries top first, in bands: every Love it above every Like it above every It's fine.
//
// A move takes a block (one entry, or several picked together, which keep their order) out of the order and puts it
// back at a slot: an index into what's left (`rest`), and the tier it joins there. A tier's slots run from the top of
// its band to just after its bottom, so where two bands meet there are two slots (the bottom of the upper tier and the
// top of the lower one), and an empty tier still has one.

export type BoardEntry = { id: string; tier: ActiveTier };
export type Slot = { index: number; tier: ActiveTier };

/** The order in bands: by tier, keeping the given order within each (a stable sort). */
export function banded<T extends BoardEntry>(order: T[]): T[] {
  return [...order].sort((a, b) => tierIndex(a.tier) - tierIndex(b.tier));
}

/** Whether every entry's tier is at or below the one before it. */
export function isBanded(order: BoardEntry[]): boolean {
  return order.every((e, i) => i === 0 || tierIndex(order[i - 1].tier) <= tierIndex(e.tier));
}

/** Where a tier's band is in a banded order: from `start` up to (not including) `end`. */
export function tierRange(order: BoardEntry[], tier: ActiveTier): { start: number; end: number } {
  const start = order.filter((e) => tierIndex(e.tier) < tierIndex(tier)).length;
  return { start, end: start + order.filter((e) => e.tier === tier).length };
}

/** Every slot in a banded order, top to bottom. */
export function slots(order: BoardEntry[]): Slot[] {
  return ACTIVE_TIERS.flatMap((tier) => {
    const { start, end } = tierRange(order, tier);
    return Array.from({ length: end - start + 1 }, (_, i) => ({ index: start + i, tier }));
  });
}

/** The block's entries in their current order, or null unless every id is in the order once. */
function blockOf<T extends BoardEntry>(order: T[], ids: string[]): T[] | null {
  if (ids.length === 0 || new Set(ids).size !== ids.length) return null;
  const block = order.filter((e) => ids.includes(e.id));
  return block.length === ids.length ? block : null;
}

/** The order without the block. */
export const without = <T extends BoardEntry>(order: T[], ids: string[]) => order.filter((e) => !ids.includes(e.id));

/**
 * The block moved to a slot (its first entry lands at `index` in the result), every entry of it in `tier`; or null
 * when the ids aren't all in the order once, or the slot isn't one of `tier`'s.
 */
export function moveBlock<T extends BoardEntry>(order: T[], ids: string[], index: number, tier: ActiveTier): T[] | null {
  const block = blockOf(order, ids);
  if (!block) return null;
  const rest = without(order, ids);
  const { start, end } = tierRange(rest, tier);
  if (!Number.isInteger(index) || index < start || index > end) return null;
  return [...rest.slice(0, index), ...block.map((e) => ({ ...e, tier })), ...rest.slice(index)];
}

/** Entries put back at the positions (and tiers) they had, as Undo does; null if the result isn't in bands. */
export function restoreEntries<T extends BoardEntry>(order: T[], entries: { entry: T; position: number }[]): T[] | null {
  const next = without(
    order,
    entries.map((e) => e.entry.id)
  );
  for (const { entry, position } of [...entries].sort((a, b) => a.position - b.position)) {
    if (!Number.isInteger(position) || position < 0 || position > next.length) return null;
    next.splice(position, 0, entry);
  }
  return isBanded(next) ? next : null;
}

// ---------- Where each kind of move goes (all as slots in the order without the block) ----------

/** The block's slot now: where its first entry is, in the order without the block, and that entry's tier. */
export function currentSlot(order: BoardEntry[], ids: string[]): Slot {
  const first = order.findIndex((e) => ids.includes(e.id));
  return { index: without(order.slice(0, first), ids).length, tier: order[first].tier };
}

const slotNumber = (all: Slot[], slot: Slot) => all.findIndex((s) => s.index === slot.index && s.tier === slot.tier);

/** `steps` slots up (negative) or down from where the block is, stopping at the ends. Crossing into a tier is a step. */
export function stepSlot(order: BoardEntry[], ids: string[], steps: number): Slot {
  const all = slots(without(order, ids));
  const here = slotNumber(all, currentSlot(order, ids));
  return all[Math.min(Math.max(here + steps, 0), all.length - 1)];
}

/** The top (Home) or bottom (End) of the whole ranking. */
export function endSlot(order: BoardEntry[], ids: string[], end: "top" | "bottom"): Slot {
  const all = slots(without(order, ids));
  return end === "top" ? all[0] : all[all.length - 1];
}

/** The top or bottom of one tier. */
export function tierEdgeSlot(order: BoardEntry[], ids: string[], tier: ActiveTier, edge: "top" | "bottom"): Slot {
  const { start, end } = tierRange(without(order, ids), tier);
  return { index: edge === "top" ? start : end, tier };
}

/**
 * Move to rank #n (from 1): the block's first entry becomes #n (or the last, past the end). Where two tiers meet, it
 * stays in its own tier if it can, otherwise joins the nearest.
 */
export function rankSlot(order: BoardEntry[], ids: string[], rank: number): Slot {
  const rest = without(order, ids);
  const index = Math.min(Math.max(Math.trunc(rank) - 1, 0), rest.length);
  const own = currentSlot(order, ids).tier;
  const candidates = slots(rest).filter((s) => s.index === index);
  candidates.sort((a, b) => Math.abs(tierIndex(a.tier) - tierIndex(own)) - Math.abs(tierIndex(b.tier) - tierIndex(own)));
  return candidates[0];
}

/** Another tier, from the row menu: joining a higher tier puts it at that tier's bottom, a lower one at its top. */
export function changeTierSlot(order: BoardEntry[], ids: string[], tier: ActiveTier): Slot {
  const own = currentSlot(order, ids);
  if (own.tier === tier) return own;
  return tierEdgeSlot(order, ids, tier, tierIndex(tier) < tierIndex(own.tier) ? "bottom" : "top");
}

/** What a drag was dropped on: a row, or a tier's header. */
export type DropTarget = { kind: "row"; id: string } | { kind: "header"; tier: ActiveTier; collapsed: boolean };

/**
 * A drag's slot. On a row: that row's place (after it when moving down, before it when moving up), in its tier. On a
 * header: the top of its tier, except moving up onto an open header, which is the bottom of the tier above it (the
 * header sits between them); a collapsed header always means the top of its tier.
 */
export function dropSlot(order: BoardEntry[], ids: string[], over: DropTarget, movingDown: boolean): Slot | null {
  const rest = without(order, ids);
  if (over.kind === "row") {
    const at = rest.findIndex((e) => e.id === over.id);
    if (at === -1) return null;
    return { index: movingDown ? at + 1 : at, tier: rest[at].tier };
  }
  const above = ACTIVE_TIERS[tierIndex(over.tier) - 1];
  if (movingDown || over.collapsed || !above) return tierEdgeSlot(order, ids, over.tier, "top");
  return tierEdgeSlot(order, ids, above, "bottom");
}
