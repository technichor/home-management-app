import { NextResponse } from "next/server";
import type { MediaListOrder, MediaType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { accessTo } from "@/lib/listAccess";
import { listExportFileName, listItemsToCSV } from "@/lib/listCsv";
import { pageTodayOrUtc } from "@/lib/today";
import { rankingToCSV } from "@/lib/media/csv";
import { mediaListRows } from "@/lib/media/lists";

/**
 * Download any list (every kind: ordinary, gift, shopping, to-do) as CSV, in its order. Anyone who can see the list can
 * export it (lib/listAccess.ts); anyone else is told there's no such list. A media list is exported in the ranking
 * file's format (docs/domains/media.md, format 1) with rank = its place in the list; its tier, rating and comparisons
 * are the exporter's own (never the owner's), and the ownership is the exporter's household's.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user?.householdId || !user.household || user.household.deletedAt) return new NextResponse("Unauthorized", { status: 401 });

  const { id } = await params;
  const list = await prisma.list.findUnique({
    where: { id },
    include: { items: { orderBy: { position: "asc" } }, shares: { select: { userId: true, canEdit: true } } },
  });
  if (!list || !accessTo(list, { id: user.id, householdId: user.householdId, role: user.role })) {
    return new NextResponse("Not found", { status: 404 });
  }

  const fileName = listExportFileName(list.name, await pageTodayOrUtc());
  const csv = list.kind === "MEDIA" && list.mediaType ? await mediaListCSV({ ...list, mediaType: list.mediaType }, { id: user.id, householdId: user.householdId }) : listItemsToCSV(list.items);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
    },
  });
}

async function mediaListCSV(
  list: { id: string; ownerUserId: string | null; mediaType: MediaType; mediaOrder: MediaListOrder | null },
  user: { id: string; householdId: string }
) {
  const rows = await mediaListRows(list, user.householdId);
  const mine = await prisma.mediaRankingEntry.findMany({
    where: { ranking: { userId: user.id, mediaType: list.mediaType }, itemId: { in: rows.map((r) => r.item.id) } },
    select: { itemId: true, tier: true, rating: true, comparisonCount: true },
  });
  const entry = new Map(mine.map((e) => [e.itemId, e]));
  return rankingToCSV(
    rows.map((r, i) => {
      const e = entry.get(r.item.id);
      const ranked = e && (e.tier === "LOVE" || e.tier === "LIKE" || e.tier === "OKAY");
      return {
        rank: i + 1,
        tmdbId: r.item.tmdbId,
        imdbId: r.item.imdbId,
        title: r.item.title,
        year: r.item.year,
        tier: e?.tier ?? null,
        rating: ranked ? e.rating : null,
        comparisons: ranked ? e.comparisonCount : null,
        owned: r.owned,
        rtCriticScore: r.item.rtCriticScore,
      };
    })
  );
}
