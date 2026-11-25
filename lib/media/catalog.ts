import type { MediaItem, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { UserError } from "@/lib/actionResult";
import { catalogSource, type SourceDetails, type SourceItem } from "@/lib/media/catalogSources";
import { omdbConfigured, omdbScores } from "@/lib/media/omdb";
import type { MediaTypeDef } from "@/lib/media/types";

// The shared catalog's upkeep, for superusers (docs/domains/media.md, Catalog). Every job runs in short batches so a
// request stays within serverless time limits, records where it got to, and resumes from there:
// - a seed walks the source's most popular items page by page up to the target size, adding new items and refreshing
//   the rest; when it reaches the end, anything it didn't find is removed, or retired if anyone has ranked, listed or
//   owned it (never deleted then);
// - the ratings backfill asks OMDb for the critic scores of items it hasn't asked about yet, until OMDb's daily limit.

/** Source pages per seed batch (5 × 20 = 100 items) and items per ratings batch: each batch is a few seconds. */
export const SEED_PAGES_PER_BATCH = 5;
export const RATINGS_PER_BATCH = 40;
/** Requests to a source at once. */
const CONCURRENCY = 6;
export const MIN_TARGET_SIZE = 20;
export const MAX_TARGET_SIZE = 10_000;

/** Run `fn` over the items, at most `limit` at a time, keeping their order in the results. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

type Scores = Pick<MediaItem, "rtCriticScore" | "metascore" | "imdbRating" | "tmdbVoteAverage">;
const NO_SCORES = { rtCriticScore: null, metascore: null, imdbRating: null };

async function catalogState(def: MediaTypeDef) {
  return prisma.mediaCatalogState.upsert({ where: { type: def.type }, create: { type: def.type }, update: {} });
}

/** Items someone has ranked, listed or owns (and so are retired rather than removed). */
const referenced: Prisma.MediaItemWhereInput = { OR: [{ rankingEntries: { some: {} } }, { ownerships: { some: {} } }, { listItems: { some: {} } }] };
const unreferenced: Prisma.MediaItemWhereInput = { rankingEntries: { none: {} }, ownerships: { none: {} }, listItems: { none: {} } };

export type CatalogStatus = {
  configured: { source: boolean; ratings: boolean };
  sourceName: string;
  targetSize: number;
  active: number;
  retired: number;
  /** The running seed's progress, or null when none is running. */
  seed: { nextPage: number; lastPage: number } | null;
  lastSeedFinishedAt: Date | null;
  ratings: { fetched: number; pending: number; noImdbId: number };
};

export async function catalogStatus(def: MediaTypeDef): Promise<CatalogStatus> {
  const source = catalogSource(def);
  const state = await catalogState(def);
  const [active, retired, fetched, pending, noImdbId] = await Promise.all([
    prisma.mediaItem.count({ where: { type: def.type, retiredAt: null } }),
    prisma.mediaItem.count({ where: { type: def.type, retiredAt: { not: null } } }),
    prisma.mediaItem.count({ where: { type: def.type, ratingsFetchedAt: { not: null } } }),
    prisma.mediaItem.count({ where: { type: def.type, ratingsFetchedAt: null, imdbId: { not: null } } }),
    prisma.mediaItem.count({ where: { type: def.type, imdbId: null } }),
  ]);
  return {
    configured: { source: source.configured(), ratings: omdbConfigured() },
    sourceName: source.name,
    targetSize: state.targetSize,
    active,
    retired,
    seed: state.nextPage === null ? null : { nextPage: state.nextPage, lastPage: Math.ceil(state.targetSize / source.pageSize) },
    lastSeedFinishedAt: state.lastRunFinishedAt,
    ratings: { fetched, pending, noImdbId },
  };
}

export async function setTargetSize(def: MediaTypeDef, size: number) {
  if (!Number.isInteger(size) || size < MIN_TARGET_SIZE || size > MAX_TARGET_SIZE) {
    throw new UserError(`The catalog size must be a whole number from ${MIN_TARGET_SIZE} to ${MAX_TARGET_SIZE.toLocaleString("en-US")}`);
  }
  await prisma.mediaCatalogState.upsert({ where: { type: def.type }, create: { type: def.type, targetSize: size }, update: { targetSize: size } });
}

/** Save a listed item: new ones are created, known ones refreshed (never un-retired: a superuser retired it). */
async function saveListed(def: MediaTypeDef, item: SourceItem, catalogRank: number, now: Date) {
  const fields = {
    title: item.title,
    year: item.year,
    posterPath: item.posterPath,
    genres: item.genres,
    tmdbVoteCount: item.tmdbVoteCount,
    tmdbVoteAverage: item.tmdbVoteAverage,
    catalogRank,
    lastSeededAt: now,
  };
  const existing = await prisma.mediaItem.findUnique({ where: { type_tmdbId: { type: def.type, tmdbId: item.externalId } } });
  if (existing) {
    // The reference score is kept in a column (so the catalog can sort and filter by it), in step with the scores.
    const scores: Scores = { ...existing, tmdbVoteAverage: item.tmdbVoteAverage };
    await prisma.mediaItem.update({ where: { id: existing.id }, data: { ...fields, referenceScore: def.referenceScore(scores) } });
    return { item: existing, isNew: false };
  }
  const created = await prisma.mediaItem.create({
    data: { type: def.type, tmdbId: item.externalId, ...fields, referenceScore: def.referenceScore({ ...NO_SCORES, tmdbVoteAverage: item.tmdbVoteAverage }) },
  });
  return { item: created, isNew: true };
}

/** Fill in what only an item's own page has (its IMDb id and runtime). */
async function saveDetails(def: MediaTypeDef, id: string, externalId: number, now: Date) {
  const details = await catalogSource(def).details(externalId);
  await prisma.mediaItem.update({
    where: { id },
    data: { imdbId: details?.imdbId ?? null, runtimeMin: details?.runtimeMin ?? null, detailsFetchedAt: now },
  });
}

export type SeedBatchResult = { added: number; refreshed: number; done: boolean; removed: number; retired: number; nextPage: number | null; lastPage: number };

/**
 * One batch of a seed: starts a run if none is running, then takes the next few pages. The last batch removes or retires
 * what the run didn't find (manually added items are kept).
 */
export async function seedCatalogBatch(def: MediaTypeDef, now: Date = new Date()): Promise<SeedBatchResult> {
  const source = catalogSource(def);
  if (!source.configured()) throw new UserError(`${source.name} isn't set up yet`);
  let state = await catalogState(def);
  if (state.nextPage === null) {
    state = await prisma.mediaCatalogState.update({ where: { type: def.type }, data: { nextPage: 1, runStartedAt: now } });
  }
  const runStartedAt = state.runStartedAt ?? now;
  let lastPage = Math.ceil(state.targetSize / source.pageSize);
  let page = state.nextPage as number;
  let added = 0;
  let refreshed = 0;
  const needDetails: { id: string; externalId: number }[] = [];

  for (let n = 0; n < SEED_PAGES_PER_BATCH && page <= lastPage; n++, page++) {
    const { items, totalPages } = await source.listPage(page);
    lastPage = Math.min(lastPage, totalPages);
    for (const [i, listed] of items.entries()) {
      const rank = (page - 1) * source.pageSize + i + 1;
      if (rank > state.targetSize) break;
      const { item, isNew } = await saveListed(def, listed, rank, now);
      if (isNew) added++;
      else refreshed++;
      if (isNew || !item.detailsFetchedAt) needDetails.push({ id: item.id, externalId: listed.externalId });
    }
  }
  await mapLimit(needDetails, CONCURRENCY, (d) => saveDetails(def, d.id, d.externalId, now));

  if (page <= lastPage) {
    await prisma.mediaCatalogState.update({ where: { type: def.type }, data: { nextPage: page } });
    return { added, refreshed, done: false, removed: 0, retired: 0, nextPage: page, lastPage };
  }

  // The run is complete: what it didn't find has dropped out of the top list.
  const stale: Prisma.MediaItemWhereInput = {
    type: def.type,
    addedManually: false,
    OR: [{ lastSeededAt: null }, { lastSeededAt: { lt: runStartedAt } }],
  };
  const retired = await prisma.mediaItem.updateMany({ where: { AND: [stale, referenced, { retiredAt: null }] }, data: { retiredAt: now } });
  const removed = await prisma.mediaItem.deleteMany({ where: { AND: [stale, unreferenced] } });
  await prisma.mediaCatalogState.update({ where: { type: def.type }, data: { nextPage: null, runStartedAt: null, lastRunFinishedAt: now } });
  return { added, refreshed, done: true, removed: removed.count, retired: retired.count, nextPage: null, lastPage };
}

/** Stop a running seed where it is (nothing is removed); the next seed starts from the top. */
export async function cancelSeed(def: MediaTypeDef) {
  await prisma.mediaCatalogState.updateMany({ where: { type: def.type }, data: { nextPage: null, runStartedAt: null } });
}

export type RatingsBatchResult = { fetched: number; limitReached: boolean; remaining: number };

/** Ask OMDb for the critic scores of the next items that haven't been asked about, most popular first. */
export async function backfillRatingsBatch(def: MediaTypeDef, now: Date = new Date()): Promise<RatingsBatchResult> {
  if (!omdbConfigured()) throw new UserError("OMDb isn't set up yet");
  const waiting = { type: def.type, ratingsFetchedAt: null, imdbId: { not: null } };
  const items = await prisma.mediaItem.findMany({ where: waiting, orderBy: [{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }], take: RATINGS_PER_BATCH });
  let fetched = 0;
  let limitReached = false;
  await mapLimit(items, CONCURRENCY, async (item) => {
    if (limitReached) return;
    const scores = await omdbScores(item.imdbId as string);
    if (scores === "LIMIT") {
      limitReached = true;
      return;
    }
    await prisma.mediaItem.update({ where: { id: item.id }, data: { ...scores, ratingsFetchedAt: now, referenceScore: def.referenceScore({ ...item, ...scores }) } });
    fetched++;
  });
  const remaining = await prisma.mediaItem.count({ where: waiting });
  return { fetched, limitReached, remaining };
}

/** Ask OMDb again for every item's scores (the backfill then works through them all again). */
export async function resetRatings(def: MediaTypeDef) {
  await prisma.mediaItem.updateMany({ where: { type: def.type }, data: { ratingsFetchedAt: null } });
}

/** Add one item by its source id (or bring back one already there), kept even when it isn't in the top list. */
export async function addCatalogItem(def: MediaTypeDef, externalId: number, now: Date = new Date()) {
  const source = catalogSource(def);
  if (!source.configured()) throw new UserError(`${source.name} isn't set up yet`);
  if (!Number.isInteger(externalId) || externalId <= 0) throw new UserError(`Enter a ${source.name} id (a whole number)`);
  const details: SourceDetails | null = await source.details(externalId);
  if (!details) throw new UserError(`${source.name} has no ${def.singular} with id ${externalId}`);
  const fields = {
    title: details.title,
    year: details.year,
    posterPath: details.posterPath,
    genres: details.genres,
    tmdbVoteCount: details.tmdbVoteCount,
    tmdbVoteAverage: details.tmdbVoteAverage,
    imdbId: details.imdbId,
    runtimeMin: details.runtimeMin,
    detailsFetchedAt: now,
    addedManually: true,
    retiredAt: null,
  };
  const key = { type_tmdbId: { type: def.type, tmdbId: externalId } };
  const existing = await prisma.mediaItem.findUnique({ where: key });
  const scores: Scores = { ...NO_SCORES, ...(existing ?? {}), tmdbVoteAverage: details.tmdbVoteAverage };
  const item = await prisma.mediaItem.upsert({
    where: key,
    create: { type: def.type, tmdbId: externalId, ...fields, referenceScore: def.referenceScore(scores) },
    update: { ...fields, referenceScore: def.referenceScore(scores) },
  });
  return { item, existed: Boolean(existing) };
}

/** Retire an item (hidden from the catalog and from triage; kept wherever it is ranked, listed or owned), or bring it back. */
export async function setItemRetired(def: MediaTypeDef, itemId: string, retired: boolean, now: Date = new Date()) {
  const item = await prisma.mediaItem.findFirst({ where: { id: itemId, type: def.type } });
  if (!item) throw new UserError(`That ${def.singular} isn't in the catalog`);
  await prisma.mediaItem.update({ where: { id: itemId }, data: { retiredAt: retired ? now : null } });
}

/** Catalog items whose title contains the text (retired ones too), for the admin page. */
export async function findCatalogItems(def: MediaTypeDef, text: string) {
  const q = text.trim();
  if (!q) return [];
  return prisma.mediaItem.findMany({
    where: { type: def.type, title: { contains: q, mode: "insensitive" } },
    orderBy: [{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }],
    take: 20,
    select: { id: true, title: true, year: true, tmdbId: true, catalogRank: true, retiredAt: true, addedManually: true },
  });
}
