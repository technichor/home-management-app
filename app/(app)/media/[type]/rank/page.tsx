import { pageMediaMember } from "@/lib/media/access";
import { pageMediaType } from "@/lib/media/pageType";
import { rankingVersion } from "@/lib/media/ranking";
import { rankedItems } from "@/lib/media/rankingViews";
import MediaRankTabs from "@/components/MediaRankTabs";
import BoardClient from "./BoardClient";

/** The ranking board: the person's ranking in order, in tier sections, to move things around. */
export default async function MediaBoardPage({ params }: { params: Promise<{ type: string }> }) {
  const def = await pageMediaType(params);
  const me = await pageMediaMember();
  const [ranked, version] = await Promise.all([rankedItems(me.id, me.householdId, def), rankingVersion(me.id, def)]);
  return (
    <>
      <MediaRankTabs slug={def.slug} />
      <BoardClient
        type={def.type}
        slug={def.slug}
        version={version}
        // Only what the rows need.
        items={ranked.map((r) => ({
          id: r.entryId,
          itemId: r.id,
          title: r.title,
          year: r.year,
          posterPath: r.posterPath,
          tier: r.tier,
          rtCriticScore: r.rtCriticScore,
          metascore: r.metascore,
          imdbRating: r.imdbRating,
          owned: r.owned,
        }))}
      />
    </>
  );
}
