"use server";

import { revalidatePath } from "next/cache";
import { requireSuperuser } from "@/lib/auth";
import { attempt, UserError } from "@/lib/actionResult";
import {
  addCatalogItem,
  addImdbBatch,
  backfillRatingsBatch,
  cancelSeed,
  fetchBoxOfficeBatch,
  findCatalogItems,
  readImdb,
  resetRatings,
  seedCatalogBatch,
  setImdbTargetSize,
  setItemRetired,
  setTargetSize,
} from "@/lib/media/catalog";
import { CatalogSourceError } from "@/lib/media/tmdb";
import { MEDIA_TYPES, type MediaTypeDef } from "@/lib/media/types";

// The catalog's upkeep (/admin/media). Superusers only: to anyone else these behave as if they don't exist. Each one
// names its category by the registry's slug; the jobs run in batches the page calls one after another.

function typeOf(slug: string): MediaTypeDef {
  const def = MEDIA_TYPES.find((t) => t.slug === slug);
  if (!def) throw new UserError("There's no such category");
  return def;
}

/** A source that can't be reached, or refuses, is reported on the page rather than failing the request. */
async function run<T extends object>(fn: () => Promise<T | void>, refresh = true) {
  await requireSuperuser();
  return attempt<T>(async () => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof CatalogSourceError) throw new UserError(e.message);
      throw e;
    } finally {
      if (refresh) revalidatePath("/admin/media");
    }
  });
}

export async function seedBatchAction(slug: string) {
  return run(() => seedCatalogBatch(typeOf(slug)));
}

export async function cancelSeedAction(slug: string) {
  return run(() => cancelSeed(typeOf(slug)));
}

export async function ratingsBatchAction(slug: string) {
  return run(() => backfillRatingsBatch(typeOf(slug)));
}

export async function resetRatingsAction(slug: string) {
  return run(() => resetRatings(typeOf(slug)));
}

export async function setTargetSizeAction(slug: string, size: number) {
  return run(() => setTargetSize(typeOf(slug), size));
}

export async function readImdbAction(slug: string) {
  return run(() => readImdb(typeOf(slug)));
}

export async function imdbBatchAction(slug: string) {
  return run(() => addImdbBatch(typeOf(slug)));
}

export async function boxOfficeBatchAction(slug: string) {
  return run(() => fetchBoxOfficeBatch(typeOf(slug)));
}

export async function setImdbTargetSizeAction(slug: string, size: number) {
  return run(() => setImdbTargetSize(typeOf(slug), size));
}

export async function addItemAction(slug: string, externalId: number) {
  return run(async () => {
    const { item, existed } = await addCatalogItem(typeOf(slug), externalId);
    return { title: item.title, year: item.year, existed };
  });
}

export async function setRetiredAction(slug: string, itemId: string, retired: boolean) {
  return run(() => setItemRetired(typeOf(slug), itemId, retired));
}

export async function findItemsAction(slug: string, text: string) {
  return run(async () => ({ items: await findCatalogItems(typeOf(slug), text) }), false);
}
