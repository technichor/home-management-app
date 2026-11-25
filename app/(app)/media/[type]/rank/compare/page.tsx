import { pageMediaMember } from "@/lib/media/access";
import { pageMediaType } from "@/lib/media/pageType";
import { rankedItems } from "@/lib/media/rankingViews";
import MediaRankTabs from "@/components/MediaRankTabs";
import MediaCompareClient from "./MediaCompareClient";

/** "Which do you like more?" over the person's active ranking. */
export default async function MediaComparePage({ params }: { params: Promise<{ type: string }> }) {
  const def = await pageMediaType(params);
  const me = await pageMediaMember();
  const ranked = await rankedItems(me.id, me.householdId, def);
  return (
    <>
      <MediaRankTabs slug={def.slug} />
      <MediaCompareClient
        type={def.type}
        slug={def.slug}
        // Only what the cards need.
        items={ranked.map((r) => ({
          id: r.id,
          text: r.title,
          detail: null,
          rating: r.rating,
          comparisonCount: r.comparisonCount,
          rank: r.rank,
          year: r.year,
          posterPath: r.posterPath,
          rtCriticScore: r.rtCriticScore,
          metascore: r.metascore,
          imdbRating: r.imdbRating,
          owned: r.owned,
        }))}
      />
    </>
  );
}
