import Papa from "papaparse";
import type { MediaListOrder, MediaType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { UserError } from "@/lib/actionResult";
import { accessTo, canEditList, visibleListsWhere, type ListViewer } from "@/lib/listAccess";
import { MEDIA_CARD_SELECT, toMediaCard, type MediaCard } from "@/lib/media/items";
import type { Ownership } from "@/lib/media/ownership";
import { ACTIVE_TIERS } from "@/lib/media/ranking";
import { rankedItems } from "@/lib/media/rankingViews";
import type { MediaTypeDef } from "@/lib/media/types";
import type { RowError } from "@/lib/media/csv";

// Media lists (docs/domains/media.md, Media lists): ordinary Domata lists of kind MEDIA, holding catalog items of one
// media type. They are shared exactly like other lists (lib/listAccess.ts). Their order either follows the owner's
// ranking of that type, live, or is their own (dragged, or pairwise, as any list). A list shows its items in its order
// and nothing else of the owner's ranking (no tiers or ratings). Items are never free text: `ListItem.text` only keeps
// the title, for plain views such as the public page.

export const MAX_LIST_ITEMS = 1000;

/** "Heat (1995)": the title kept in an item's text. */
export const listItemText = (item: { title: string; year: number | null }) => `${item.title}${item.year ? ` (${item.year})` : ""}`;

type OrderedList = { id: string; ownerUserId: string | null; mediaType: MediaType | null; mediaOrder: MediaListOrder | null };

/**
 * A media list's items in its order. Following the ranking: the owner's ranked items in rank order, then the rest in
 * the order they were added. Its own order: by position.
 */
export async function orderedListItems<T extends { mediaItemId: string | null; position: number }>(list: OrderedList, items: T[]): Promise<T[]> {
  const byPosition = [...items].sort((a, b) => a.position - b.position);
  if (list.mediaOrder !== "RANKING" || !list.ownerUserId || !list.mediaType) return byPosition;
  const entries = await prisma.mediaRankingEntry.findMany({
    where: {
      ranking: { userId: list.ownerUserId, mediaType: list.mediaType },
      tier: { in: [...ACTIVE_TIERS] },
      itemId: { in: items.flatMap((i) => (i.mediaItemId ? [i.mediaItemId] : [])) },
    },
    select: { itemId: true, position: true },
  });
  const rank = new Map(entries.map((e) => [e.itemId, e.position as number]));
  const at = (i: T) => (i.mediaItemId !== null && rank.has(i.mediaItemId) ? (rank.get(i.mediaItemId) as number) : Infinity);
  // A stable sort: unranked items keep their added order, after the ranked ones.
  return byPosition.sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
}

export type MediaListRow = { listItemId: string; item: MediaCard; owned: Ownership | null; rating: number; comparisonCount: number };

/** A media list's items in its order, as cards, with the viewer's household's ownership. */
export async function mediaListRows(list: OrderedList, householdId: string): Promise<MediaListRow[]> {
  const items = await prisma.listItem.findMany({
    where: { listId: list.id, mediaItemId: { not: null } },
    select: {
      id: true,
      mediaItemId: true,
      position: true,
      rating: true,
      comparisonCount: true,
      mediaItem: { select: { ...MEDIA_CARD_SELECT, ownerships: { where: { householdId, status: "OWNED" }, select: { ownedOn: true, bestFormat: true } } } },
    },
  });
  return (await orderedListItems(list, items)).map((i) => {
    const { ownerships, ...card } = i.mediaItem as NonNullable<typeof i.mediaItem>;
    return { listItemId: i.id, item: toMediaCard(card), owned: ownerships[0] ?? null, rating: i.rating, comparisonCount: i.comparisonCount };
  });
}

/** Append catalog items of the list's type, skipping any already on it. Returns how many were added. */
export async function addToMediaList(listId: string, def: MediaTypeDef, itemIds: string[]): Promise<{ added: number; skipped: number }> {
  const unique = [...new Set(itemIds)];
  const items = await prisma.mediaItem.findMany({ where: { id: { in: unique }, type: def.type }, select: { id: true, title: true, year: true } });
  if (items.length !== unique.length) throw new UserError(`Only ${def.plural} from the catalog can go on this list`);
  const already = new Set((await prisma.listItem.findMany({ where: { listId, mediaItemId: { in: unique } }, select: { mediaItemId: true } })).map((i) => i.mediaItemId));
  const byId = new Map(items.map((i) => [i.id, i]));
  const toAdd = unique.filter((id) => !already.has(id)).map((id) => byId.get(id) as { id: string; title: string; year: number | null });
  const count = await prisma.listItem.count({ where: { listId } });
  if (count + toAdd.length > MAX_LIST_ITEMS) throw new UserError(`A list can hold at most ${MAX_LIST_ITEMS.toLocaleString("en-US")} ${def.plural}`);
  const last = await prisma.listItem.aggregate({ where: { listId }, _max: { position: true } });
  const start = (last._max.position ?? -1) + 1;
  // Appended with the default rating, as any list item (a pairwise list re-sorts them on its next answer).
  await prisma.listItem.createMany({ data: toAdd.map((i, n) => ({ listId, mediaItemId: i.id, text: listItemText(i), position: start + n })) });
  return { added: toAdd.length, skipped: unique.length - toAdd.length };
}

/** A new media list of the type, the person's own (personal until they share it), following their ranking unless said. */
export async function createMediaList(viewer: { id: string; householdId: string }, def: MediaTypeDef, name: string, order: MediaListOrder = "RANKING") {
  const clean = name.trim();
  if (!clean) throw new UserError("Give the list a name");
  if (clean.length > 120) throw new UserError("A list name can be at most 120 characters");
  return prisma.list.create({
    data: { householdId: viewer.householdId, ownerUserId: viewer.id, name: clean, kind: "MEDIA", mediaType: def.type, mediaOrder: order, sharedWithHousehold: false, tags: [] },
  });
}

/** "Save top N as list": a snapshot of the person's top N, in its own order (it doesn't follow later changes). */
export async function saveTopAsList(viewer: { id: string; householdId: string }, def: MediaTypeDef, n: number, name: string) {
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIST_ITEMS) throw new UserError(`Choose how many, from 1 to ${MAX_LIST_ITEMS.toLocaleString("en-US")}`);
  const top = (await rankedItems(viewer.id, viewer.householdId, def)).slice(0, n);
  if (top.length === 0) throw new UserError(`Your ranking is empty: sort some ${def.plural} first`);
  const list = await createMediaList(viewer, def, name, "LIST");
  await addToMediaList(list.id, def, top.map((t) => t.id));
  return list;
}

/** The person's media lists of the type that they can change, and whether the item is on each (for "Add to list"). */
export async function listsForItem(viewer: ListViewer, def: MediaTypeDef, itemId: string) {
  const lists = await prisma.list.findMany({
    where: { ...visibleListsWhere(viewer), kind: "MEDIA", mediaType: def.type, archivedAt: null },
    include: { shares: { select: { userId: true, canEdit: true } }, items: { where: { mediaItemId: itemId }, select: { id: true } } },
    orderBy: { createdAt: "desc" },
  });
  return lists
    .filter((l) => canEditList(accessTo(l, viewer)))
    .map((l) => ({ id: l.id, name: l.name, has: l.items.length > 0 }));
}

/**
 * A media list import: `tmdb_id` (plus optional title and year, for people) per row. Returns the TMDB ids in order,
 * and row errors for rows that aren't ids.
 */
export function parseMediaListCSV(text: string): { tmdbIds: number[]; errors: RowError[]; fileError: string | null } {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), { header: true, skipEmptyLines: "greedy", transformHeader: (h) => h.trim().toLowerCase() });
  if (!(parsed.meta.fields as string[]).includes("tmdb_id")) return { tmdbIds: [], errors: [], fileError: 'The file needs a "tmdb_id" column' };
  const tmdbIds: number[] = [];
  const errors: RowError[] = [];
  parsed.data.forEach((row, i) => {
    const raw = (row.tmdb_id ?? "").trim();
    const id = Number(raw);
    if (!raw || !Number.isInteger(id) || id <= 0) errors.push({ row: i + 2, column: "tmdb_id", message: raw ? `"${raw}" isn't a TMDB id` : "is required" });
    else tmdbIds.push(id);
  });
  return { tmdbIds, errors, fileError: null };
}

/** Import into a media list: append the file's items that are in the catalog; report ids that aren't, changing nothing else. */
export async function importIntoMediaList(listId: string, def: MediaTypeDef, text: string) {
  const parsed = parseMediaListCSV(text);
  if (parsed.fileError) throw new UserError(parsed.fileError);
  const items = await prisma.mediaItem.findMany({ where: { type: def.type, tmdbId: { in: parsed.tmdbIds } }, select: { id: true, tmdbId: true } });
  const byTmdb = new Map(items.map((i) => [i.tmdbId as number, i.id]));
  const unknown = [...new Set(parsed.tmdbIds.filter((id) => !byTmdb.has(id)))];
  const result = await addToMediaList(listId, def, parsed.tmdbIds.flatMap((id) => (byTmdb.has(id) ? [byTmdb.get(id) as string] : [])));
  return { ...result, unknown, errors: parsed.errors };
}
