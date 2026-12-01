"use client";

import type { MediaType } from "@prisma/client";
import CompareClient, { type CompareItem, type FocusMode } from "@/components/CompareClient";
import MediaPoster from "@/components/MediaPoster";
import MediaOwnershipBadge from "@/components/MediaOwnershipBadge";
import { criticLabel } from "@/lib/media/items";
import type { Ownership } from "@/lib/media/ownership";
import { mediaTypeDef } from "@/lib/media/types";
import { compareAction, triageAction } from "@/app/(app)/media/actions";

export type CompareCard = CompareItem & {
  rank: number;
  year: number | null;
  posterPath: string | null;
  rtCriticScore: number | null;
  metascore: number | null;
  imdbRating: number | null;
  owned: Ownership | null;
};

/** How many make up "Top" and "Least compared". */
export const FOCUS_SIZE = 150;

/** Which items pairs are drawn from (Top first: it's the default); every answer re-sorts within each tier. */
export const FOCUS_MODES: FocusMode<CompareCard>[] = [
  { key: "top", label: `Top ${FOCUS_SIZE}`, select: (items) => [...items].sort((a, b) => a.rank - b.rank).slice(0, FOCUS_SIZE) },
  { key: "least", label: "Least compared", select: (items) => [...items].sort((a, b) => a.comparisonCount - b.comparisonCount).slice(0, FOCUS_SIZE) },
  { key: "all", label: "All", select: (items) => items },
];

export default function MediaCompareClient({ type, slug, items }: { type: MediaType; slug: string; items: CompareCard[] }) {
  const def = mediaTypeDef(type);
  return (
    <CompareClient<CompareCard>
      items={items}
      compare={(a, b, outcome) => compareAction(slug, a, b, outcome)}
      backHref={`/media/${slug}/rank`}
      backLabel="Back to my ranking"
      question={def.rankingQuestion}
      emptyText={`Comparing needs at least two ${def.plural} you love, like or find fine. Sort some first.`}
      sortedNoun="ranking"
      keyboard
      focusModes={FOCUS_MODES}
      dismiss={{ label: "Haven't seen this one", run: (item) => triageAction(slug, item.id, "NOT_SEEN") }}
      renderCard={(item) => (
        <span className="media-compare-card">
          <MediaPoster path={item.posterPath} title={item.text} width={140} />
          <span className="media-compare-title">{item.text}</span>
          <span className="muted media-compare-meta">{[item.year, criticLabel(item)].filter(Boolean).join(" · ")}</span>
          <MediaOwnershipBadge ownership={item.owned} />
        </span>
      )}
    />
  );
}
