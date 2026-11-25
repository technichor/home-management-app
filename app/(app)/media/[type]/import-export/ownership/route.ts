import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { mediaEnabledFor } from "@/lib/media/access";
import { ownershipToCSV } from "@/lib/media/csv";
import { mediaTypeBySlug } from "@/lib/media/types";
import { pageTodayOrUtc } from "@/lib/today";

/** Download the household's ownership of a category (every owned item) as format 2, for backups and round trips. */
export async function GET(_request: Request, { params }: { params: Promise<{ type: string }> }) {
  const user = await getSessionUser();
  if (!user?.householdId || !user.household || user.household.deletedAt || !(await mediaEnabledFor(user.id))) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const def = mediaTypeBySlug((await params).type);
  if (!def) return new NextResponse("Not found", { status: 404 });

  const rows = await prisma.mediaOwnership.findMany({
    where: { householdId: user.householdId, status: "OWNED", item: { type: def.type } },
    orderBy: [{ item: { title: "asc" } }, { item: { year: "asc" } }],
    select: { ownedOn: true, bestFormat: true, item: { select: { tmdbId: true, imdbId: true, title: true, year: true } } },
  });
  const csv = ownershipToCSV(rows.map((r) => ({ mediaType: def.type, ...r.item, status: "OWNED", ownedOn: r.ownedOn, bestFormat: r.bestFormat })));
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${def.fileStem}-ownership-${await pageTodayOrUtc()}.csv"`,
    },
  });
}
