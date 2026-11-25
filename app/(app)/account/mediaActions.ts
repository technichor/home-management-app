"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { attempt } from "@/lib/actionResult";

// Turning Media on or off, for the signed-in person only (docs/domains/media.md). Turning it off hides it and keeps
// their rankings and lists; the household's ownership isn't theirs to take along either way.

/** Turn Media on (with every enabled category). Turning it on again keeps the date it was first turned on. */
export async function enableMediaAction() {
  const user = await requireMember();
  return attempt(async () => {
    const existing = await prisma.mediaUserSettings.findUnique({ where: { userId: user.id } });
    if (!existing?.enabledAt) {
      await prisma.mediaUserSettings.upsert({
        where: { userId: user.id },
        create: { userId: user.id, enabledAt: new Date() },
        update: { enabledAt: new Date() },
      });
    }
    revalidatePath("/", "layout");
  });
}

export async function disableMediaAction() {
  const user = await requireMember();
  return attempt(async () => {
    await prisma.mediaUserSettings.updateMany({ where: { userId: user.id }, data: { enabledAt: null } });
    revalidatePath("/", "layout");
  });
}
