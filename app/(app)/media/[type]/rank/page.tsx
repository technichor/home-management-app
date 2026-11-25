import { pageMediaMember } from "@/lib/media/access";
import { pageMediaType } from "@/lib/media/pageType";
import { tierCounts } from "@/lib/media/ranking";
import { parseTriageFilter, triageQueue } from "@/lib/media/rankingViews";
import MediaRankTabs from "@/components/MediaRankTabs";
import TriageClient from "./TriageClient";

/** Triage: one item at a time, into Love it, Like it, It's fine or Haven't seen; or revisit one tier (?filter=). */
export default async function MediaRankPage({ params, searchParams }: { params: Promise<{ type: string }>; searchParams: Promise<{ filter?: string }> }) {
  const def = await pageMediaType(params);
  const me = await pageMediaMember();
  const filter = parseTriageFilter((await searchParams).filter);
  const [counts, queue] = await Promise.all([tierCounts(me.id, def), triageQueue(me.id, me.householdId, def, filter)]);
  return (
    <>
      <MediaRankTabs slug={def.slug} />
      <TriageClient key={filter} type={def.type} slug={def.slug} filter={filter} counts={counts} initialQueue={queue} />
    </>
  );
}
