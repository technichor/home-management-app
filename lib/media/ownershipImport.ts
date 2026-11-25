import type { MediaFormat, MediaPlatform } from "@prisma/client";
import { prisma } from "@/lib/db";
import { parseOwnershipCSV, type OwnershipFileRow, type RowError } from "@/lib/media/csv";
import type { MediaTypeDef } from "@/lib/media/types";

// Importing household ownership (docs/domains/media.md, How Domata applies an ownership import). A preview comes
// first and nothing changes until the person confirms; applying works the plan out again from the file and the
// database as they are then, so it applies exactly what a fresh preview would show. Only movies in the file change,
// unless "Treat movies missing from this file as not owned" is ticked. Re-importing the same file changes nothing.

export type ImportChange = {
  itemId: string;
  title: string;
  year: number | null;
  kind: "owned" | "changed" | "notOwned";
  ownedOn: MediaPlatform[];
  bestFormat: MediaFormat | null;
};

export type ImportPlan = {
  fileError: string | null;
  changes: ImportChange[];
  counts: { owned: number; changed: number; notOwned: number; unchanged: number; notInCatalog: number; invalid: number };
  errors: RowError[];
  /** The rows that matched no catalog item, to download so a superuser can add them. */
  notInCatalog: OwnershipFileRow[];
};

const sameWhere = (a: { ownedOn: MediaPlatform[]; bestFormat: MediaFormat | null }, b: { ownedOn: MediaPlatform[]; bestFormat: MediaFormat | null }) =>
  a.bestFormat === b.bestFormat && a.ownedOn.length === b.ownedOn.length && a.ownedOn.every((p) => b.ownedOn.includes(p));

export async function planOwnershipImport(householdId: string, def: MediaTypeDef, csvText: string, treatMissingAsNotOwned: boolean): Promise<ImportPlan> {
  const parsed = parseOwnershipCSV(csvText, { mediaType: def.type, platforms: def.platforms, discFormats: def.discFormats });
  const empty = { owned: 0, changed: 0, notOwned: 0, unchanged: 0, notInCatalog: 0, invalid: parsed.errors.length };
  if (parsed.fileError) return { fileError: parsed.fileError, changes: [], counts: empty, errors: [], notInCatalog: [] };

  // Match by tmdb_id, then imdb_id (never by title).
  const tmdbIds = parsed.rows.flatMap((r) => (r.tmdbId === null ? [] : [r.tmdbId]));
  const imdbIds = parsed.rows.flatMap((r) => (r.imdbId === null ? [] : [r.imdbId]));
  const items = await prisma.mediaItem.findMany({
    where: { type: def.type, OR: [{ tmdbId: { in: tmdbIds } }, { imdbId: { in: imdbIds } }] },
    select: { id: true, tmdbId: true, imdbId: true, title: true, year: true },
  });
  const byTmdb = new Map(items.flatMap((i) => (i.tmdbId === null ? [] : [[i.tmdbId, i] as const])));
  const byImdb = new Map(items.flatMap((i) => (i.imdbId === null ? [] : [[i.imdbId, i] as const])));

  const current = await prisma.mediaOwnership.findMany({
    where: { householdId, item: { type: def.type } },
    select: { itemId: true, status: true, ownedOn: true, bestFormat: true, item: { select: { title: true, year: true } } },
  });
  const now = new Map(current.map((c) => [c.itemId, c]));

  const changes: ImportChange[] = [];
  const counts = { ...empty };
  const notInCatalog: OwnershipFileRow[] = [];
  const errors = [...parsed.errors];
  const inFile = new Set<string>();

  for (const row of parsed.rows) {
    const item = (row.tmdbId !== null ? byTmdb.get(row.tmdbId) : undefined) ?? (row.imdbId !== null ? byImdb.get(row.imdbId) : undefined);
    if (!item) {
      notInCatalog.push(row);
      continue;
    }
    if (inFile.has(item.id)) {
      // Two rows (one by TMDB id, one by IMDb id) that are the same movie.
      errors.push({ row: row.row, column: row.tmdbId !== null ? "tmdb_id" : "imdb_id", message: `is ${item.title} again` });
      continue;
    }
    inFile.add(item.id);
    const had = now.get(item.id);
    const ownedNow = had?.status === "OWNED";
    const base = { itemId: item.id, title: item.title, year: item.year };
    if (row.status === "OWNED") {
      if (!ownedNow) changes.push({ ...base, kind: "owned", ownedOn: row.ownedOn, bestFormat: row.bestFormat });
      else if (!sameWhere(row, had)) changes.push({ ...base, kind: "changed", ownedOn: row.ownedOn, bestFormat: row.bestFormat });
      else counts.unchanged++;
    } else if (ownedNow) {
      changes.push({ ...base, kind: "notOwned", ownedOn: [], bestFormat: null });
    } else {
      counts.unchanged++;
    }
  }

  if (treatMissingAsNotOwned) {
    for (const c of current) {
      if (c.status === "OWNED" && !inFile.has(c.itemId)) {
        changes.push({ itemId: c.itemId, title: c.item.title, year: c.item.year, kind: "notOwned", ownedOn: [], bestFormat: null });
      }
    }
  }

  counts.owned = changes.filter((c) => c.kind === "owned").length;
  counts.changed = changes.filter((c) => c.kind === "changed").length;
  counts.notOwned = changes.filter((c) => c.kind === "notOwned").length;
  counts.notInCatalog = notInCatalog.length;
  counts.invalid = errors.length;
  return { fileError: null, changes, counts, errors, notInCatalog };
}

/** Apply an import: write each change (source IMPORT, by this person) and record it in the history, in one transaction. */
export async function applyOwnershipImport(householdId: string, userId: string, def: MediaTypeDef, csvText: string, fileName: string, treatMissingAsNotOwned: boolean) {
  const plan = await planOwnershipImport(householdId, def, csvText, treatMissingAsNotOwned);
  if (plan.fileError) return plan;
  await prisma.$transaction(async (tx) => {
    for (const c of plan.changes) {
      const data = { status: c.kind === "notOwned" ? ("NOT_OWNED" as const) : ("OWNED" as const), ownedOn: c.ownedOn, bestFormat: c.bestFormat, source: "IMPORT" as const, updatedByUserId: userId };
      await tx.mediaOwnership.upsert({ where: { householdId_itemId: { householdId, itemId: c.itemId } }, create: { householdId, itemId: c.itemId, ...data }, update: data });
    }
    await tx.mediaOwnershipImport.create({
      data: {
        householdId,
        mediaType: def.type,
        byUserId: userId,
        fileName: fileName.slice(0, 200),
        ownedCount: plan.counts.owned,
        changedCount: plan.counts.changed,
        notOwnedCount: plan.counts.notOwned,
        unchangedCount: plan.counts.unchanged,
        notInCatalogCount: plan.counts.notInCatalog,
        invalidCount: plan.counts.invalid,
      },
    });
  });
  return plan;
}

/** The household's recent imports of a category, newest first. */
export async function recentImports(householdId: string, def: MediaTypeDef, take = 20) {
  const rows = await prisma.mediaOwnershipImport.findMany({
    where: { householdId, mediaType: def.type },
    orderBy: { createdAt: "desc" },
    take,
    include: { byUser: { select: { firstName: true, lastName: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    fileName: r.fileName,
    at: r.createdAt.toISOString(),
    by: r.byUser ? `${r.byUser.firstName} ${r.byUser.lastName}` : null,
    counts: { owned: r.ownedCount, changed: r.changedCount, notOwned: r.notOwnedCount, unchanged: r.unchangedCount, notInCatalog: r.notInCatalogCount, invalid: r.invalidCount },
  }));
}
