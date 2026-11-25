import { pageMediaMember } from "@/lib/media/access";
import { pageMediaType } from "@/lib/media/pageType";
import { rankedItems } from "@/lib/media/rankingViews";
import MediaRankTabs from "@/components/MediaRankTabs";
import RankingListClient from "./RankingListClient";

/** My ranking: the person's active ranking in order, to drag, filter and export. */
export default async function MediaRankingListPage({ params }: { params: Promise<{ type: string }> }) {
  const def = await pageMediaType(params);
  const me = await pageMediaMember();
  const ranked = await rankedItems(me.id, me.householdId, def);
  return (
    <>
      <MediaRankTabs slug={def.slug} />
      <RankingListClient
        type={def.type}
        slug={def.slug}
        items={ranked.map((r) => ({
          id: r.id,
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
