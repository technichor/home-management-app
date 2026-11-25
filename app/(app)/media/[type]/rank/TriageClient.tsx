"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { App, Button, Empty, Segmented, Tag } from "antd";
import type { MediaTier, MediaType } from "@prisma/client";
import MediaPoster from "@/components/MediaPoster";
import MediaOwnershipBadge from "@/components/MediaOwnershipBadge";
import { criticLabel } from "@/lib/media/items";
import { TIER_LABELS } from "@/lib/media/ranking";
import type { TriageCard, TriageFilter } from "@/lib/media/rankingViews";
import { mediaTypeDef } from "@/lib/media/types";
import { triageAction, triageQueueAction } from "@/app/(app)/media/actions";

const ANSWERS: { tier: MediaTier; key: string; label: string }[] = [
  { tier: "LOVE", key: "1", label: "Love it" },
  { tier: "LIKE", key: "2", label: "Like it" },
  { tier: "OKAY", key: "3", label: "It's fine" },
  { tier: "SKIP", key: "0", label: "Haven't seen / not for me" },
];

const FILTER_LABELS: Record<TriageFilter, string> = { NEW: "Not sorted", LOVE: "Love it", LIKE: "Like it", OKAY: "It's fine", SKIP: "Skipped" };
const FILTER_COUNT: Record<TriageFilter, MediaTier> = { NEW: "UNSORTED", LOVE: "LOVE", LIKE: "LIKE", OKAY: "OKAY", SKIP: "SKIP" };

/** Fetch more when this few are left. */
const REFILL_AT = 10;

/**
 * Triage: one item at a time, most voted first. Each answer is saved at once (and places the item in the ranking);
 * Undo takes the last answer back. Keys 1, 2, 3 and 0 answer.
 */
export default function TriageClient({
  type,
  slug,
  filter,
  counts: initialCounts,
  initialQueue,
}: {
  type: MediaType;
  slug: string;
  filter: TriageFilter;
  counts: Record<MediaTier, number>;
  initialQueue: TriageCard[];
}) {
  const router = useRouter();
  const { message } = App.useApp();
  const def = mediaTypeDef(type);
  const [queue, setQueue] = useState(initialQueue);
  const [counts, setCounts] = useState(initialCounts);
  const [last, setLast] = useState<{ item: TriageCard; tier: MediaTier; previous: MediaTier | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [exhausted, setExhausted] = useState(initialQueue.length === 0);
  const [answered, setAnswered] = useState<string[]>([]);
  const refilling = useRef(false);
  const current = queue[0];

  const recount = (from: MediaTier | null, to: MediaTier) =>
    setCounts((c) => ({ ...c, [from ?? "UNSORTED"]: c[from ?? "UNSORTED"] - 1, [to]: c[to] + 1 }));

  /** Fetch more in the background (answering carries on meanwhile), one fetch at a time. */
  async function refill(rest: TriageCard[], done: string[]) {
    if (exhausted || refilling.current || rest.length >= REFILL_AT) return;
    refilling.current = true;
    try {
      const result = await triageQueueAction(slug, filter, [...rest.map((i) => i.id), ...done]);
      if (!result.ok) return;
      if (result.items.length === 0) setExhausted(true);
      setQueue((q) => [...q, ...result.items.filter((i) => !q.some((x) => x.id === i.id) && !done.includes(i.id))]);
    } finally {
      refilling.current = false;
    }
  }

  async function answer(tier: MediaTier) {
    if (!current || busy) return;
    setBusy(true);
    try {
      const result = await triageAction(slug, current.id, tier);
      if (!result.ok) return message.error(result.error);
      const rest = queue.slice(1);
      const done = [...answered, current.id];
      setQueue(rest);
      setAnswered(done);
      setLast({ item: current, tier, previous: result.previous });
      recount(result.previous, tier);
      void refill(rest, done);
    } finally {
      setBusy(false);
    }
  }

  /** Take the last answer back (the button only shows while there is one, and is off while saving). */
  async function undo(undone: NonNullable<typeof last>) {
    setBusy(true);
    try {
      const back = undone.previous ?? "UNSORTED";
      const result = await triageAction(slug, undone.item.id, back);
      if (!result.ok) return message.error(result.error);
      setQueue((q) => [undone.item, ...q]);
      setAnswered((a) => a.filter((id) => id !== undone.item.id));
      recount(undone.tier, back);
      setLast(null);
    } finally {
      setBusy(false);
    }
  }

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.target instanceof HTMLElement && e.target.closest("input, textarea")) return;
    const match = ANSWERS.find((a) => a.key === e.key);
    if (match) answer(match.tier);
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  return (
    <div className="media-triage">
      <Segmented<TriageFilter>
        aria-label="Show"
        value={filter}
        onChange={(f) => router.push(f === "NEW" ? `/media/${slug}/rank` : `/media/${slug}/rank?filter=${f}`)}
        options={(Object.keys(FILTER_LABELS) as TriageFilter[]).map((f) => ({ value: f, label: `${FILTER_LABELS[f]} (${counts[FILTER_COUNT[f]].toLocaleString("en-US")})` }))}
      />

      {current ? (
        <div className="media-triage-card">
          <MediaPoster path={current.posterPath} title={current.title} width={220} />
          <div className="media-triage-title">
            {current.title}
            {current.year && <span className="muted"> ({current.year})</span>}
          </div>
          <div className="muted">{criticLabel(current) ?? "No critic score yet"}</div>
          <MediaOwnershipBadge ownership={current.owned} />
          {current.tier && current.tier !== "UNSORTED" && <Tag>Now: {TIER_LABELS[current.tier]}</Tag>}
          <div className="media-triage-answers">
            {ANSWERS.map((a) => (
              <Button key={a.tier} type={a.tier === "SKIP" ? "default" : "primary"} ghost={a.tier !== "SKIP" && a.tier !== "LOVE"} disabled={busy} onClick={() => answer(a.tier)}>
                {a.label} <kbd>{a.key}</kbd>
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <Empty
          style={{ padding: "32px 0" }}
          description={filter === "NEW" ? `You've sorted every ${def.singular} in the catalog.` : `No ${def.plural} in ${FILTER_LABELS[filter]}.`}
        />
      )}

      {last && (
        <div className="muted">
          {last.item.title}: {TIER_LABELS[last.tier]}.{" "}
          <Button type="link" size="small" style={{ padding: 0 }} disabled={busy} onClick={() => undo(last)}>
            Undo
          </Button>
        </div>
      )}
    </div>
  );
}
