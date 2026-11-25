import { prisma } from "@/lib/db";
import { pageMediaMember } from "@/lib/media/access";
import { pageMediaType } from "@/lib/media/pageType";
import { accessTo, visibilityOf, visibleListsWhere } from "@/lib/listAccess";
import MyListsClient from "./MyListsClient";

/** The media lists of this category the person can see (their own, the household's, and those shared with them). */
export default async function MediaListsPage({ params }: { params: Promise<{ type: string }> }) {
  const def = await pageMediaType(params);
  const me = await pageMediaMember();
  const lists = await prisma.list.findMany({
    where: { ...visibleListsWhere(me), kind: "MEDIA", mediaType: def.type, archivedAt: null },
    include: { shares: { select: { userId: true, canEdit: true } }, owner: { select: { firstName: true, lastName: true } }, _count: { select: { items: true } } },
    orderBy: { createdAt: "desc" },
  });
  return (
    <MyListsClient
      type={def.type}
      slug={def.slug}
      lists={lists.map((l) => ({
        id: l.id,
        name: l.name,
        count: l._count.items,
        order: l.mediaOrder ?? "LIST",
        visibility: visibilityOf({ sharedWithHousehold: l.sharedWithHousehold, publicToken: l.publicToken, shareCount: l.shares.length }),
        owner: l.ownerUserId === me.id || !l.owner ? null : `${l.owner.firstName} ${l.owner.lastName}`,
        canEdit: accessTo(l, me) !== "view",
      }))}
    />
  );
}
