import type { MediaItem, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { UserError } from "@/lib/actionResult";
import { catalogSource, type SourceDetails, type SourceItem } from "@/lib/media/catalogSources";
import { catalogScore } from "@/lib/media/catalogScore";
import { boostedVotes, readImdbTitles } from "@/lib/media/imdb";
import { omdbConfigured, omdbScores } from "@/lib/media/omdb";
import type { MediaTypeDef } from "@/lib/media/types";

// The shared catalog's upkeep, for superusers (docs/domains/media.md, Catalog). Every job runs in short batches so a
// request stays within serverless time limits, records where it got to, and resumes from there:
// - a seed walks the source's most popular items page by page up to the target size, adding new items and refreshing
//   the rest; when it reaches the end, anything it didn't find is removed, or retired if anyone has ranked, listed or
//   owned it (never deleted then);
// - the ratings backfill asks OMDb for the critic scores of items it hasn't asked about yet, until OMDb's daily limit;
// - an IMDb read takes IMDb's vote counts for every item and its top list, then adds the top titles the catalog doesn't
//   have yet in batches (looked up on the source by IMDb id). A seed never removes what IMDb's top list has;
// - the box office job asks the source for each item's box office and original language, and again each month for
//   this year's and last year's releases, whose figures are still growing.
// After a seed, an IMDb read, a box office pass and an add by id, the catalog is ranked again (rankCatalog): the rank is what Sort new,
// "Most voted" and the backfill go by.

/** Source pages per seed batch (5 × 20 = 100 items), items per ratings batch and per IMDb batch: each a few seconds. */
export const SEED_PAGES_PER_BATCH = 5;
export const RATINGS_PER_BATCH = 40;
export const IMDB_PER_BATCH = 50;
export const BOX_OFFICE_PER_BATCH = 100;
/** Recent releases' box office is asked for again once it's this old. */
export const BOX_OFFICE_REFRESH_DAYS = 30;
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

/** Items someone has ranked, listed, owns or wants (and so are retired rather than removed). */
const referenced: Prisma.MediaItemWhereInput = { OR: [{ rankingEntries: { some: {} } }, { ownerships: { some: {} } }, { listItems: { some: {} } }, { wants: { some: {} } }] };
const unreferenced: Prisma.MediaItemWhereInput = { rankingEntries: { none: {} }, ownerships: { none: {} }, listItems: { none: {} }, wants: { none: {} } };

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
  /** IMDb's top list: its size, when it was last read, how many of it are in the catalog and how many wait to be added. */
  imdb: { targetSize: number; readAt: Date | null; listed: number; queued: number };
  /** Box office: how many items have it, and how many wait for it (new, or a recent release due a refresh). */
  boxOffice: { fetched: number; pending: number };
};

export async function catalogStatus(def: MediaTypeDef, now: Date = new Date()): Promise<CatalogStatus> {
  const source = catalogSource(def);
  const state = await catalogState(def);
  const [active, retired, fetched, pending, noImdbId, listed, boxOfficeFetched, boxOfficePending] = await Promise.all([
    prisma.mediaItem.count({ where: { type: def.type, retiredAt: null } }),
    prisma.mediaItem.count({ where: { type: def.type, retiredAt: { not: null } } }),
    prisma.mediaItem.count({ where: { type: def.type, ratingsFetchedAt: { not: null } } }),
    prisma.mediaItem.count({ where: { type: def.type, ratingsFetchedAt: null, imdbId: { not: null } } }),
    prisma.mediaItem.count({ where: { type: def.type, imdbId: null } }),
    prisma.mediaItem.count({ where: { type: def.type, imdbListedAt: { not: null } } }),
    prisma.mediaItem.count({ where: { type: def.type, boxOfficeFetchedAt: { not: null } } }),
    prisma.mediaItem.count({ where: boxOfficeWaiting(def, now) }),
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
    imdb: { targetSize: state.imdbTargetSize, readAt: state.imdbReadAt, listed, queued: state.imdbQueue.length },
    boxOffice: { fetched: boxOfficeFetched, pending: boxOfficePending },
  };
}

function checkSize(size: number, what: string) {
  if (!Number.isInteger(size) || size < MIN_TARGET_SIZE || size > MAX_TARGET_SIZE) {
    throw new UserError(`${what} must be a whole number from ${MIN_TARGET_SIZE} to ${MAX_TARGET_SIZE.toLocaleString("en-US")}`);
  }
}

export async function setTargetSize(def: MediaTypeDef, size: number) {
  checkSize(size, "The catalog size");
  await prisma.mediaCatalogState.upsert({ where: { type: def.type }, create: { type: def.type, targetSize: size }, update: { targetSize: size } });
}

export async function setImdbTargetSize(def: MediaTypeDef, size: number) {
  checkSize(size, "The size of IMDb's top list");
  await prisma.mediaCatalogState.upsert({ where: { type: def.type }, create: { type: def.type, imdbTargetSize: size }, update: { imdbTargetSize: size } });
}

/**
 * Rank the whole catalog, 1 = most likely to have been seen: by `catalogScore` (IMDb votes and box office), then, for
 * items IMDb has no count for, by TMDB votes; then by title. Writes only the ranks that changed; returns how many.
 */
export async function rankCatalog(def: MediaTypeDef, now: Date = new Date()): Promise<number> {
  const items = await prisma.mediaItem.findMany({
    where: { type: def.type },
    select: { id: true, title: true, year: true, imdbVotes: true, boxOffice: true, originalLanguage: true, tmdbVoteCount: true, catalogRank: true },
  });
  const thisYear = now.getUTCFullYear();
  const scores = new Map(items.map((i) => [i.id, catalogScore(i, thisYear) ?? -1]));
  const score = (i: (typeof items)[number]) => scores.get(i.id) as number;
  items.sort((a, b) => score(b) - score(a) || (b.tmdbVoteCount ?? -1) - (a.tmdbVoteCount ?? -1) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const changed = items.map((item, i) => ({ id: item.id, rank: i + 1, was: item.catalogRank })).filter((r) => r.rank !== r.was);
  if (changed.length > 0) {
    await prisma.$executeRaw`
      UPDATE "MediaItem" AS m SET "catalogRank" = v.rank::int
      FROM unnest(${changed.map((r) => r.id)}::text[], ${changed.map((r) => String(r.rank))}::text[]) AS v(id, rank)
      WHERE m.id = v.id`;
  }
  return changed.length;
}

/** Save a listed item: new ones are created, known ones refreshed (never un-retired: a superuser retired it). */
async function saveListed(def: MediaTypeDef, item: SourceItem, now: Date) {
  const fields = {
    title: item.title,
    year: item.year,
    posterPath: item.posterPath,
    genres: item.genres,
    tmdbVoteCount: item.tmdbVoteCount,
    tmdbVoteAverage: item.tmdbVoteAverage,
    originalLanguage: item.originalLanguage,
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

/** Fill in what only an item's own page has (its IMDb id, runtime and box office). */
async function saveDetails(def: MediaTypeDef, id: string, externalId: number, now: Date) {
  const details = await catalogSource(def).details(externalId);
  await prisma.mediaItem.update({
    where: { id },
    data: { imdbId: details?.imdbId ?? null, runtimeMin: details?.runtimeMin ?? null, detailsFetchedAt: now, ...boxOfficeFields(details, now) },
  });
}

/** An item's box office fields from its details (none: TMDB no longer has it, so no figure and no new language). */
const boxOfficeFields = (details: SourceDetails | null, now: Date) => ({
  boxOffice: details?.boxOffice ?? 0,
  ...(details ? { originalLanguage: details.originalLanguage } : {}),
  boxOfficeFetchedAt: now,
});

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
      const { item, isNew } = await saveListed(def, listed, now);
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

  // The run is complete: what it didn't find has dropped out of the top list (unless it's in IMDb's).
  const stale: Prisma.MediaItemWhereInput = {
    type: def.type,
    addedManually: false,
    imdbListedAt: null,
    OR: [{ lastSeededAt: null }, { lastSeededAt: { lt: runStartedAt } }],
  };
  const retired = await prisma.mediaItem.updateMany({ where: { AND: [stale, referenced, { retiredAt: null }] }, data: { retiredAt: now } });
  const removed = await prisma.mediaItem.deleteMany({ where: { AND: [stale, unreferenced] } });
  await prisma.mediaCatalogState.update({ where: { type: def.type }, data: { nextPage: null, runStartedAt: null, lastRunFinishedAt: now } });
  await rankCatalog(def, now);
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
    ...boxOfficeFields(details, now),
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
  await rankCatalog(def, now);
  return { item, existed: Boolean(existing) };
}

export type ImdbReadResult = { titles: number; inCatalog: number; queued: number; reranked: number };

/**
 * Read IMDb's data files: every item's IMDb vote count, and IMDb's top list (its most-voted titles of the type, recent
 * ones boosted, up to the list's size). Items in the list are marked so a seed keeps them; the ones the catalog doesn't
 * have yet are queued for `addImdbBatch` (as "<imdb id>:<votes>"). Then the catalog is ranked again.
 */
export async function readImdb(def: MediaTypeDef, now: Date = new Date()): Promise<ImdbReadResult> {
  const state = await catalogState(def);
  const titles = await readImdbTitles(def.imdbTitleTypes);
  const votes = new Map(titles.map((t) => [t.imdbId, t.votes]));
  const thisYear = now.getUTCFullYear();
  const top = titles
    .map((t) => ({ ...t, boosted: boostedVotes(t.votes, t.year, thisYear) }))
    .sort((a, b) => b.boosted - a.boosted || a.imdbId.localeCompare(b.imdbId))
    .slice(0, state.imdbTargetSize);
  const topIds = top.map((t) => t.imdbId);

  // Counts only grow, so an item the files don't list (under IMDB_MIN_VOTES, or an id IMDb dropped) keeps its last one.
  const items = await prisma.mediaItem.findMany({ where: { type: def.type, imdbId: { not: null } }, select: { id: true, imdbId: true, imdbVotes: true } });
  const changed = items.flatMap((i) => {
    const count = votes.get(i.imdbId as string);
    return count !== undefined && count !== i.imdbVotes ? [{ id: i.id, votes: count }] : [];
  });
  if (changed.length > 0) {
    await prisma.$executeRaw`
      UPDATE "MediaItem" AS m SET "imdbVotes" = v.votes::int
      FROM unnest(${changed.map((r) => r.id)}::text[], ${changed.map((r) => String(r.votes))}::text[]) AS v(id, votes)
      WHERE m.id = v.id`;
  }
  await prisma.mediaItem.updateMany({ where: { type: def.type, imdbListedAt: { not: null }, imdbId: { notIn: topIds } }, data: { imdbListedAt: null } });
  await prisma.mediaItem.updateMany({ where: { type: def.type, imdbId: { in: topIds } }, data: { imdbListedAt: now } });

  const known = new Set(items.map((i) => i.imdbId));
  const queue = top.filter((t) => !known.has(t.imdbId)).map((t) => `${t.imdbId}:${t.votes}`);
  await prisma.mediaCatalogState.update({ where: { type: def.type }, data: { imdbReadAt: now, imdbQueue: queue } });
  const reranked = await rankCatalog(def, now);
  return { titles: titles.length, inCatalog: topIds.length - queue.length, queued: queue.length, reranked };
}

export type ImdbBatchResult = { added: number; matched: number; notFound: number; remaining: number };

/**
 * Add the next titles waiting from IMDb's top list: each is looked up on the source by its IMDb id and added (or, if the
 * source's id is already in the catalog under another IMDb id, that item takes this one). Titles the source doesn't
 * have are dropped. When none are left, the catalog is ranked again.
 */
export async function addImdbBatch(def: MediaTypeDef, now: Date = new Date()): Promise<ImdbBatchResult> {
  const source = catalogSource(def);
  if (!source.configured()) throw new UserError(`${source.name} isn't set up yet`);
  const state = await catalogState(def);
  const batch = state.imdbQueue.slice(0, IMDB_PER_BATCH);
  let added = 0;
  let matched = 0;
  let notFound = 0;
  await mapLimit(batch, CONCURRENCY, async (entry) => {
    const [imdbId, count] = entry.split(":");
    const fromImdb = { imdbId, imdbVotes: Number(count), imdbListedAt: now };
    const externalId = await source.idForImdbId(imdbId);
    const existing = externalId === null ? null : await prisma.mediaItem.findUnique({ where: { type_tmdbId: { type: def.type, tmdbId: externalId } } });
    if (existing) {
      await prisma.mediaItem.update({ where: { id: existing.id }, data: fromImdb });
      matched++;
      return;
    }
    const details = externalId === null ? null : await source.details(externalId);
    if (!details) {
      notFound++;
      return;
    }
    const fields = {
      title: details.title,
      year: details.year,
      posterPath: details.posterPath,
      genres: details.genres,
      tmdbVoteCount: details.tmdbVoteCount,
      tmdbVoteAverage: details.tmdbVoteAverage,
      runtimeMin: details.runtimeMin,
      detailsFetchedAt: now,
      ...boxOfficeFields(details, now),
      ...fromImdb,
      referenceScore: def.referenceScore({ ...NO_SCORES, tmdbVoteAverage: details.tmdbVoteAverage }),
    };
    // An upsert, in case two IMDb ids lead to the same source id in one batch.
    await prisma.mediaItem.upsert({ where: { type_tmdbId: { type: def.type, tmdbId: details.externalId } }, create: { type: def.type, tmdbId: details.externalId, ...fields }, update: fromImdb });
    added++;
  });
  const rest = state.imdbQueue.slice(batch.length);
  await prisma.mediaCatalogState.update({ where: { type: def.type }, data: { imdbQueue: rest } });
  if (rest.length === 0) await rankCatalog(def, now);
  return { added, matched, notFound, remaining: rest.length };
}

/** Items waiting for their box office: never asked, or released this year or last and last asked a month ago or more. */
function boxOfficeWaiting(def: MediaTypeDef, now: Date): Prisma.MediaItemWhereInput {
  const due = new Date(now.getTime() - BOX_OFFICE_REFRESH_DAYS * 24 * 60 * 60 * 1000);
  return {
    type: def.type,
    tmdbId: { not: null },
    OR: [{ boxOfficeFetchedAt: null }, { year: { gte: now.getUTCFullYear() - 1 }, boxOfficeFetchedAt: { lt: due } }],
  };
}

export type BoxOfficeBatchResult = { fetched: number; remaining: number };

/** Ask the source for the box office and original language of the next items waiting, highest ranked first. When none are left, the catalog is ranked again. */
export async function fetchBoxOfficeBatch(def: MediaTypeDef, now: Date = new Date()): Promise<BoxOfficeBatchResult> {
  const source = catalogSource(def);
  if (!source.configured()) throw new UserError(`${source.name} isn't set up yet`);
  const waiting = boxOfficeWaiting(def, now);
  const items = await prisma.mediaItem.findMany({
    where: waiting,
    orderBy: [{ catalogRank: { sort: "asc", nulls: "last" } }, { title: "asc" }],
    take: BOX_OFFICE_PER_BATCH,
    select: { id: true, tmdbId: true },
  });
  await mapLimit(items, CONCURRENCY, async (item) => {
    const details = await source.details(item.tmdbId as number);
    await prisma.mediaItem.update({ where: { id: item.id }, data: boxOfficeFields(details, now) });
  });
  const remaining = await prisma.mediaItem.count({ where: waiting });
  if (remaining === 0 && items.length > 0) await rankCatalog(def, now);
  return { fetched: items.length, remaining };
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
