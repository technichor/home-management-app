"use server";

import { revalidatePath } from "next/cache";
import type { MediaListOrder } from "@prisma/client";
import { prisma } from "@/lib/db";
import { attempt, UserError } from "@/lib/actionResult";
import { accessTo, canEditList } from "@/lib/listAccess";
import { requireMediaMember } from "@/lib/media/access";
import { MEDIA_CARD_SELECT, toMediaCard } from "@/lib/media/items";
import { addToMediaList, createMediaList, importIntoMediaList, listsForItem, orderedListItems, saveTopAsList } from "@/lib/media/lists";
import { mediaTypeBySlug, mediaTypeDef, type MediaTypeDef } from "@/lib/media/types";

// Media lists' own actions (the rest, such as sharing, renaming and deleting, are Lists' own). Public endpoints: each
// requires a member with Media on, and the list rules of lib/listAccess.ts; a list the caller can't see is "not found".

function typeOf(slug: string): MediaTypeDef {
  const def = mediaTypeBySlug(slug);
  if (!def) throw new UserError("There's no such category");
  return def;
}

/** A media list the caller can change (or `manage`, for its order), with its type's registry entry. */
async function editableMediaList(listId: string, me: { id: string; householdId: string; role: string }, need: "edit" | "manage" = "edit") {
  const list = await prisma.list.findUnique({ where: { id: listId }, include: { shares: { select: { userId: true, canEdit: true } } } });
  const access = list ? accessTo(list, me) : null;
  if (!list || !access || list.kind !== "MEDIA" || !list.mediaType) throw new UserError("List not found");
  if (!canEditList(access)) throw new UserError("This list is shared with you to view, not to change");
  if (need === "manage" && access !== "manage") throw new UserError("Only the list's owner can do that");
  return { list, def: mediaTypeDef(list.mediaType) };
}

function refresh(slug: string, listId?: string) {
  revalidatePath(`/media/${slug}/lists`);
  revalidatePath("/lists");
  if (listId) revalidatePath(`/lists/${listId}`);
}

export async function createMediaListAction(slug: string, name: string) {
  const me = await requireMediaMember();
  return attempt(async () => {
    const list = await createMediaList(me, typeOf(slug), String(name ?? ""));
    refresh(slug);
    return { id: list.id };
  });
}

/** Add one catalog item to a list (from "Add to list", or the list's own search). */
export async function addToMediaListAction(listId: string, itemId: string) {
  const me = await requireMediaMember();
  return attempt(async () => {
    const { list, def } = await editableMediaList(listId, me);
    const result = await addToMediaList(list.id, def, [itemId]);
    if (result.added === 0) throw new UserError("It's already on this list");
    refresh(def.slug, list.id);
  });
}

/** Take a catalog item off a list. */
export async function removeFromMediaListAction(listId: string, itemId: string) {
  const me = await requireMediaMember();
  return attempt(async () => {
    const { list, def } = await editableMediaList(listId, me);
    await prisma.listItem.deleteMany({ where: { listId: list.id, mediaItemId: itemId } });
    refresh(def.slug, list.id);
  });
}

/**
 * Follow the owner's ranking, or keep the list's own order. Switching to its own order keeps the order it shows now
 * (the ranking's) as its positions, so nothing jumps.
 */
export async function setMediaOrderAction(listId: string, order: MediaListOrder) {
  const me = await requireMediaMember();
  return attempt(async () => {
    if (order !== "RANKING" && order !== "LIST") throw new UserError("Choose an order");
    const { list, def } = await editableMediaList(listId, me, "manage");
    if (list.mediaOrder === order) return;
    const shown = order === "LIST" ? await orderedListItems(list, await prisma.listItem.findMany({ where: { listId: list.id }, select: { id: true, mediaItemId: true, position: true } })) : [];
    await prisma.$transaction([
      ...shown.flatMap((item, position) => (item.position === position ? [] : [prisma.listItem.update({ where: { id: item.id }, data: { position } })])),
      // Following the ranking, a list can't also be pairwise.
      prisma.list.update({ where: { id: list.id }, data: { mediaOrder: order, ...(order === "RANKING" && { sortMode: "MANUAL" as const }) } }),
    ]);
    refresh(def.slug, list.id);
  });
}

/** Save the person's top N as a new list (a snapshot, in its own order). */
export async function saveTopAsListAction(slug: string, n: number, name: string) {
  const me = await requireMediaMember();
  return attempt(async () => {
    const list = await saveTopAsList(me, typeOf(slug), n, String(name ?? ""));
    refresh(slug);
    return { id: list.id };
  });
}

/** The person's lists of the type they can change, and whether the item is on each. */
export async function listsForItemAction(slug: string, itemId: string) {
  const me = await requireMediaMember();
  return attempt(async () => ({ lists: await listsForItem(me, typeOf(slug), itemId) }));
}

/** Catalog items whose title contains the text, to add to a list. */
export async function searchCatalogAction(slug: string, text: string) {
  await requireMediaMember();
  return attempt(async () => {
    const def = typeOf(slug);
    const q = String(text ?? "").trim();
    if (!q) return { items: [] };
    const items = await prisma.mediaItem.findMany({
      where: { type: def.type, retiredAt: null, title: { contains: q, mode: "insensitive" } },
      orderBy: [{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }],
      take: 12,
      select: MEDIA_CARD_SELECT,
    });
    return { items: items.map(toMediaCard) };
  });
}

/** Append a file's items (by tmdb_id) to a list; ids that aren't in the catalog are reported, nothing else changes. */
export async function importMediaListAction(listId: string, csvText: string) {
  const me = await requireMediaMember();
  return attempt(async () => {
    if (typeof csvText !== "string" || !csvText.trim()) throw new UserError("The file is empty");
    const { list, def } = await editableMediaList(listId, me);
    const result = await importIntoMediaList(list.id, def, csvText);
    refresh(def.slug, list.id);
    return result;
  });
}
