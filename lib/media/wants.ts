import { prisma } from "@/lib/db";
import { UserError } from "@/lib/actionResult";
import type { MediaTypeDef } from "@/lib/media/types";

// What a person wants (docs/domains/media.md, Browsing): their own mark, kept even once the household owns the item
// (the wish list just leaves owned items out), so it comes back if the household stops owning it.

/** Mark an item wanted, or not, for the person. */
export async function setWant(userId: string, def: MediaTypeDef, itemId: string, want: boolean) {
  const item = await prisma.mediaItem.findFirst({ where: { id: itemId, type: def.type }, select: { id: true } });
  if (!item) throw new UserError(`That ${def.singular} isn't in the catalog`);
  if (want) await prisma.mediaWant.upsert({ where: { userId_itemId: { userId, itemId } }, create: { userId, itemId }, update: {} });
  else await prisma.mediaWant.deleteMany({ where: { userId, itemId } });
}

export async function isWanted(userId: string, itemId: string): Promise<boolean> {
  return (await prisma.mediaWant.count({ where: { userId, itemId } })) > 0;
}
