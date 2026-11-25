import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { mediaEnabledFor } from "@/lib/media/access";
import { rankedItems } from "@/lib/media/rankingViews";
import { rankingFileName, rankingToCSV } from "@/lib/media/csv";
import { mediaTypeBySlug } from "@/lib/media/types";
import { pageTodayOrUtc } from "@/lib/today";

/**
 * Download the person's own ranking (Love it, Like it, It's fine) in rank order, as format 1 of docs/domains/media.md,
 * with the household's ownership. `?top=N` exports only the first N (the Top N view).
 */
export async function GET(request: Request, { params }: { params: Promise<{ type: string }> }) {
  const user = await getSessionUser();
  if (!user?.householdId || !user.household || user.household.deletedAt || !(await mediaEnabledFor(user.id))) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const def = mediaTypeBySlug((await params).type);
  if (!def) return new NextResponse("Not found", { status: 404 });

  const topParam = Number(new URL(request.url).searchParams.get("top"));
  const top = Number.isInteger(topParam) && topParam > 0 ? topParam : undefined;
  const ranked = (await rankedItems(user.id, user.householdId, def)).slice(0, top);

  const csv = rankingToCSV(
    ranked.map((r) => ({
      rank: r.rank,
      tmdbId: r.tmdbId,
      imdbId: r.imdbId,
      title: r.title,
      year: r.year,
      tier: r.tier,
      rating: r.rating,
      comparisons: r.comparisonCount,
      owned: r.owned,
      rtCriticScore: r.rtCriticScore,
    }))
  );
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${rankingFileName(def.fileStem, await pageTodayOrUtc(), top)}"`,
    },
  });
}
