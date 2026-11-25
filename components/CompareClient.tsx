"use client";

import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import Link from "next/link";
import { Alert, Button, Empty, App, Segmented } from "antd";
import { pickPair, ComparisonOutcome } from "@/lib/elo";
import type { ActionResult } from "@/lib/actionResult";

export type CompareItem = {
  id: string;
  text: string;
  /** A second line under the text (a list item's quantity, a to-do's assignee). */
  detail: string | null;
  rating: number;
  comparisonCount: number;
};

/** A narrower set of items to draw pairs from (Media's "Top 150"); every answer still re-sorts the whole ranking. */
export type FocusMode<T> = { key: string; label: string; select: (items: T[]) => T[] };

/**
 * "Which matters more?": two items at a time; each answer is saved by `compare` (which re-sorts the list) and the next
 * pair is the most informative one left. Shared by Lists, the to-do list and Media; Media also words the question,
 * draws its own cards, answers by keyboard, lets an item leave ("Haven't seen this one") and narrows the pairs.
 */
export default function CompareClient<T extends CompareItem>({
  items: initialItems,
  compare,
  backHref,
  backLabel = "Back to the list",
  question = "Which matters more?",
  emptyText = "Prioritizing needs at least two unchecked items.",
  sortedNoun = "list",
  renderCard,
  keyboard = false,
  dismiss,
  focusModes,
}: {
  items: T[];
  compare: (itemAId: string, itemBId: string, outcome: ComparisonOutcome) => Promise<ActionResult<{ a: number; b: number }>>;
  backHref: string;
  backLabel?: string;
  question?: string;
  emptyText?: string;
  /** What gets re-sorted, in the reassurance under the cards ("list", "ranking"). */
  sortedNoun?: string;
  renderCard?: (item: T) => ReactNode;
  /** ← picks the left one, → the right one, ↓ "about equal", S skips the pair. */
  keyboard?: boolean;
  /** An action under each card that takes the item out of the comparison (it records no comparison). */
  dismiss?: { label: string; run: (item: T) => Promise<ActionResult> };
  focusModes?: FocusMode<T>[];
}) {
  const { message } = App.useApp();
  const [items, setItems] = useState(initialItems);
  const [focus, setFocus] = useState(focusModes?.[0].key);
  const pool = (all: T[], key = focus) => focusModes?.find((m) => m.key === key)?.select(all) ?? all;
  const [pair, setPair] = useState(() => pickPair(pool(initialItems)));
  const [done, setDone] = useState(0);
  const [busy, setBusy] = useState(false);

  /** Answer for the pair on screen (only called while there is one). */
  async function choose(outcome: ComparisonOutcome) {
    const [a, b] = pair as NonNullable<typeof pair>;
    setBusy(true);
    try {
      const next = await compare(a.id, b.id, outcome);
      if (!next.ok) return message.error(next.error);
      const updated = items.map((i) =>
        i.id === a.id
          ? { ...i, rating: next.a, comparisonCount: i.comparisonCount + 1 }
          : i.id === b.id
            ? { ...i, rating: next.b, comparisonCount: i.comparisonCount + 1 }
            : i
      );
      setItems(updated);
      setPair(pickPair(pool(updated), [a.id, b.id]));
      setDone((n) => n + 1);
    } catch (e) {
      message.error(e instanceof Error ? e.message : "Could not save that comparison");
    } finally {
      setBusy(false);
    }
  }

  const skip = () => pair && setPair(pickPair(pool(items), [pair[0].id, pair[1].id]));

  async function leave(item: T) {
    setBusy(true);
    try {
      const result = await (dismiss as NonNullable<typeof dismiss>).run(item);
      if (!result.ok) return message.error(result.error);
      const remaining = items.filter((i) => i.id !== item.id);
      setItems(remaining);
      setPair(pickPair(pool(remaining)));
    } finally {
      setBusy(false);
    }
  }

  // ← left, → right, ↓ about equal, S skip; not while typing or while an answer is being saved.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (busy || !pair || (e.target instanceof HTMLElement && e.target.closest("input, textarea"))) return;
    const answer = ({ ArrowLeft: "A", ArrowRight: "B", ArrowDown: "EQUAL" } as Record<string, ComparisonOutcome>)[e.key];
    if (answer) {
      e.preventDefault();
      choose(answer);
    } else if (e.key === "s" || e.key === "S") {
      skip();
    }
  });
  useEffect(() => {
    if (!keyboard) return;
    const handler = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [keyboard]);

  const focusSwitch = focusModes && (
    <Segmented
      aria-label="Focus"
      value={focus}
      onChange={(key) => {
        setFocus(key as string);
        setPair(pickPair(pool(items, key as string)));
      }}
      options={focusModes.map((m) => ({ value: m.key, label: m.label }))}
      style={{ marginBottom: 12 }}
    />
  );

  if (items.length < 2 || !pair) {
    return (
      <>
        {focusSwitch}
        <Empty description={emptyText}>
          <Link href={backHref}>
            <Button>{backLabel}</Button>
          </Link>
        </Empty>
      </>
    );
  }

  const [a, b] = pair;

  const card = (item: T, outcome: ComparisonOutcome) => (
    <div style={{ flex: "1 1 240px", display: "flex", flexDirection: "column", gap: 6 }}>
      <button
        type="button"
        onClick={() => choose(outcome)}
        disabled={busy}
        className="compare-card"
        style={{
          minHeight: 120,
          padding: 16,
          border: "1px solid var(--border-strong)",
          borderRadius: 8,
          background: "var(--surface)",
          cursor: busy ? "wait" : "pointer",
          fontSize: 18,
          fontWeight: 500,
        }}
      >
        {renderCard ? (
          renderCard(item)
        ) : (
          <>
            {item.text}
            {item.detail && <div style={{ fontSize: 13, fontWeight: 400, color: "var(--muted)", marginTop: 4 }}>{item.detail}</div>}
          </>
        )}
      </button>
      {dismiss && (
        <Button type="link" size="small" disabled={busy} onClick={() => leave(item)}>
          {dismiss.label}
        </Button>
      )}
    </div>
  );

  return (
    <div style={{ maxWidth: 720 }}>
      {focusSwitch}
      <h3 style={{ marginTop: 0, fontSize: 18, fontWeight: 600 }}>{question}</h3>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        {card(a, "A")}
        {card(b, "B")}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Button onClick={() => choose("EQUAL")} disabled={busy}>
          About equal
        </Button>
        <Button onClick={skip} disabled={busy}>
          Skip this pair
        </Button>
        <span style={{ flex: 1 }} />
        <Link href={backHref}>
          <Button type="primary">Done</Button>
        </Link>
      </div>
      {keyboard && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Keys: ← left, → right, ↓ about equal, S skip.</div>}
      <Alert
        style={{ marginTop: 16 }}
        type="info"
        title={
          done === 0
            ? `You can stop at any time. The ${sortedNoun} is re-sorted after every answer.`
            : `${done} comparison${done === 1 ? "" : "s"} made. The ${sortedNoun} is already re-sorted; keep going or press Done.`
        }
      />
    </div>
  );
}
