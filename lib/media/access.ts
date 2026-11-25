import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { pageMember, requireMember } from "@/lib/auth";

// Media is opt-in per person and off by default (docs/domains/media.md). Only someone who has turned it on sees the
// nav entry, the pages and the data; every Media page and action goes through one of these.

/** Whether this person has turned Media on. */
export async function mediaEnabledFor(userId: string): Promise<boolean> {
  const settings = await prisma.mediaUserSettings.findUnique({ where: { userId }, select: { enabledAt: true } });
  return Boolean(settings?.enabledAt);
}

/** For Media pages: the signed-in member, who must have Media on; anyone else is sent to the Account page to turn it on. */
export async function pageMediaMember() {
  const member = await pageMember();
  if (!(await mediaEnabledFor(member.id))) redirect("/account#media");
  return member;
}

/** For Media server actions (public endpoints): the member, refused unless Media is on for them. */
export async function requireMediaMember() {
  const member = await requireMember();
  if (!(await mediaEnabledFor(member.id))) throw new Error("Media is turned off for you");
  return member;
}
