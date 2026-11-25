import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { accessTo } from "@/lib/listAccess";
import { listExportFileName, listItemsToCSV } from "@/lib/listCsv";
import { pageTodayOrUtc } from "@/lib/today";

/**
 * Download any list (every kind: ordinary, gift, shopping, to-do) as CSV, in its order. Anyone who can see the list can
 * export it (lib/listAccess.ts); anyone else is told there's no such list.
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
  return new NextResponse(listItemsToCSV(list.items), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
    },
  });
}
