import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { mediaEnabledFor } from "@/lib/media/access";
import { BROWSE_VIEWS, type BrowseView } from "@/lib/media/browse";
import { parseCatalogQuery } from "@/lib/media/catalogQuery";
import { libraryFileName, libraryToCSV } from "@/lib/media/csv";
import { libraryRows } from "@/lib/media/libraryExport";
import { mediaTypeBySlug } from "@/lib/media/types";
import { pageTodayOrUtc } from "@/lib/today";

/**
 * Download a view (?view=favorites, collection, wishlist or all; favorites by default) with the search, filters and
 * sort of its address, every page of it, as the library export (format 3).
 */
export async function GET(request: Request, { params }: { params: Promise<{ type: string }> }) {
  const user = await getSessionUser();
  if (!user?.householdId || !user.household || user.household.deletedAt || !(await mediaEnabledFor(user.id))) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const def = mediaTypeBySlug((await params).type);
  if (!def) return new NextResponse("Not found", { status: 404 });

  const search = new URL(request.url).searchParams;
  const asked = search.get("view") as BrowseView;
  const view = BROWSE_VIEWS.includes(asked) ? asked : "favorites";
  const query = parseCatalogQuery(Object.fromEntries(search), def);
  const rows = await libraryRows(def, view, query, { userId: user.id, householdId: user.householdId });
  return new NextResponse(libraryToCSV(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${libraryFileName(def.fileStem, view, await pageTodayOrUtc())}"`,
    },
  });
}
