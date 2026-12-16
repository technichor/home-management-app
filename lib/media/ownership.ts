import type { MediaChangeSource, MediaFormat, MediaOwnershipStatus, MediaPlatform, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { UserError } from "@/lib/actionResult";
import { FORMAT_LABELS, PLATFORM_LABELS, type MediaTypeDef } from "@/lib/media/types";

// Household ownership (docs/domains/media.md, Household ownership): whether the household owns an item, where (a disc
// and/or digital platforms) and its best format. It belongs to the household: everyone in it who uses Media sees and
// changes the same. Set by hand or by CSV import; Domata never detects it. No row = not owned. Physical vs. digital is
// never stored: DISC is physical, every other platform digital.

export type Ownership = { ownedOn: MediaPlatform[]; bestFormat: MediaFormat | null };

/** What the screens are sent about an item's ownership (null = not owned). */
export type OwnershipView = Ownership & { source: MediaChangeSource; updatedBy: string | null; updatedAt: string };

export const isDigital = (p: MediaPlatform) => p !== "DISC";

/**
 * Check where an item is owned against its type, and work out the best format: a disc's format (required with DISC,
 * from the type's disc formats), otherwise DIGITAL; nothing until it's owned somewhere.
 */
export function normalizeOwnership(def: MediaTypeDef, ownedOn: MediaPlatform[], discFormat: MediaFormat | null): Ownership {
  const unknown = ownedOn.find((p) => !def.platforms.includes(p));
  if (unknown) throw new UserError(`A ${def.singular} can't be owned on ${unknown}`);
  const where = def.platforms.filter((p) => ownedOn.includes(p));
  if (where.includes("DISC")) {
    if (discFormat === null) return { ownedOn: where, bestFormat: null };
    if (!def.discFormats.includes(discFormat)) throw new UserError(`Choose the disc's format: ${def.discFormats.map((f) => FORMAT_LABELS[f]).join(", ")}`);
    return { ownedOn: where, bestFormat: discFormat };
  }
  return { ownedOn: where, bestFormat: where.length > 0 ? "DIGITAL" : null };
}

/** A short badge: "4K disc · Movies Anywhere", "Blu-ray disc", "Apple TV", or just "Owned" when where isn't known. */
export function ownershipLabel(o: Ownership): string {
  const parts = o.ownedOn.map((p) =>
    p === "DISC" ? (o.bestFormat && o.bestFormat !== "DIGITAL" ? `${o.bestFormat === "UHD_BLURAY" ? "4K" : FORMAT_LABELS[o.bestFormat]} disc` : "Disc") : PLATFORM_LABELS[p]
  );
  return parts.length ? parts.join(" · ") : "Owned";
}

/** The shortest badge, for a poster or a narrow button: the best format ("4K", "Blu-ray", "DVD", "Digital"), else "Disc" or "Owned". */
export function shortOwnership(o: Ownership): string {
  if (o.bestFormat === "UHD_BLURAY") return "4K";
  if (o.bestFormat) return FORMAT_LABELS[o.bestFormat];
  return o.ownedOn.includes("DISC") ? "Disc" : "Owned";
}

/** The household's ownership of these items, by item id (owned ones only; not owned is no entry). */
export async function householdOwnership(householdId: string, itemIds: string[]): Promise<Map<string, OwnershipView>> {
  if (itemIds.length === 0) return new Map();
  const rows = await prisma.mediaOwnership.findMany({
    where: { householdId, itemId: { in: itemIds }, status: "OWNED" },
    select: { itemId: true, ownedOn: true, bestFormat: true, source: true, updatedAt: true, updatedBy: { select: { firstName: true, lastName: true } } },
  });
  return new Map(
    rows.map((r) => [
      r.itemId,
      { ownedOn: r.ownedOn, bestFormat: r.bestFormat, source: r.source, updatedBy: r.updatedBy ? `${r.updatedBy.firstName} ${r.updatedBy.lastName}` : null, updatedAt: r.updatedAt.toISOString() },
    ])
  );
}

/** Who last changed an item's ownership, and how, whether or not it's owned now (for the details drawer). */
export async function lastOwnershipChange(householdId: string, itemId: string) {
  const row = await prisma.mediaOwnership.findUnique({
    where: { householdId_itemId: { householdId, itemId } },
    select: { status: true, source: true, updatedAt: true, updatedBy: { select: { firstName: true, lastName: true } } },
  });
  return row && { status: row.status, source: row.source, updatedAt: row.updatedAt.toISOString(), updatedBy: row.updatedBy ? `${row.updatedBy.firstName} ${row.updatedBy.lastName}` : null };
}

/** Mark an item owned (where, and the disc's format) or not owned, by hand. Not owned is kept as a row, for its history. */
export async function setOwnership(
  householdId: string,
  userId: string,
  def: MediaTypeDef,
  itemId: string,
  change: { owned: boolean; ownedOn?: MediaPlatform[]; discFormat?: MediaFormat | null }
) {
  const item = await prisma.mediaItem.findFirst({ where: { id: itemId, type: def.type }, select: { id: true } });
  if (!item) throw new UserError(`That ${def.singular} isn't in the catalog`);
  const status: MediaOwnershipStatus = change.owned ? "OWNED" : "NOT_OWNED";
  const where: Ownership = change.owned ? normalizeOwnership(def, change.ownedOn ?? [], change.discFormat ?? null) : { ownedOn: [], bestFormat: null };
  const data = { status, ...where, source: "MANUAL" as const, updatedByUserId: userId };
  await prisma.mediaOwnership.upsert({
    where: { householdId_itemId: { householdId, itemId } },
    create: { householdId, itemId, ...data },
    update: data,
  });
  return where;
}

/** The ownership filters (from the address): owned or not, where, best format, and upgrades (owned, but no 4K disc). */
export const OWNED_FILTERS = ["yes", "no", "upgrades"] as const;
export type OwnedFilter = (typeof OWNED_FILTERS)[number];
export type WhereFilter = "disc" | "digital" | MediaPlatform;

/** A filter on catalog items for the household's ownership. */
export function ownershipWhere(
  def: MediaTypeDef,
  householdId: string,
  filter: { owned: OwnedFilter | null; where: WhereFilter | null; format: MediaFormat | null }
): Prisma.MediaItemWhereInput[] {
  const owned = { householdId, status: "OWNED" as const };
  const out: Prisma.MediaItemWhereInput[] = [];
  if (filter.owned === "yes") out.push({ ownerships: { some: owned } });
  if (filter.owned === "no") out.push({ ownerships: { none: owned } });
  if (filter.owned === "upgrades") out.push({ ownerships: { some: { ...owned, OR: [{ bestFormat: null }, { bestFormat: { not: "UHD_BLURAY" } }] } } });
  if (filter.where === "disc") out.push({ ownerships: { some: { ...owned, ownedOn: { has: "DISC" } } } });
  else if (filter.where === "digital") out.push({ ownerships: { some: { ...owned, ownedOn: { hasSome: def.platforms.filter(isDigital) } } } });
  else if (filter.where) out.push({ ownerships: { some: { ...owned, ownedOn: { has: filter.where } } } });
  if (filter.format) out.push({ ownerships: { some: { ...owned, bestFormat: filter.format } } });
  return out;
}
