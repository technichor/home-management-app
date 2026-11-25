# Build brief: Elo pairwise ranking ("Which matters more?"), reused from Domata

**For:** Claude, building a pairwise ranking feature in a new movie repository app.
**Source of truth:** the Domata repo, `technichor/home-management-app` (public), pinned to commit `76d8ec6` (2026-11-09). Every link below points at that exact commit, so the code won't drift under you.

---

## 1. What the feature does, in one paragraph

The user ranks a collection by answering "which of these two do you prefer?" over and over. Each item carries an Elo rating (starts at 1500) and a comparison count (starts at 0). Each answer — A, B, or "about equal" — updates the two items' ratings with the standard Elo formula (K = 32). The whole collection is then re-sorted by rating, and that order is written to a single `position` field, which is the only thing the UI uses to display order. The user can stop at any point; every answer improves the order a little, and the order is saved after every answer, not at the end of a session. The next pair is chosen to be the most useful one: an item that has been compared least, matched against the item closest to it in rating.

---

## 2. Files to read first (in this order)

| # | File | What it is | Reuse how |
|---|---|---|---|
| 1 | [`lib/elo.ts`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/lib/elo.ts) | The math and the pair picker. ~60 lines, pure TypeScript, no framework or database dependencies. | **Copy verbatim.** |
| 2 | [`tests/lib/elo.test.ts`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/tests/lib/elo.test.ts) | Vitest unit tests for the math and pair picker. | **Copy verbatim** (adjust the `@/lib/elo` import path if needed). |
| 3 | [`app/(app)/lists/[id]/compare/CompareClient.tsx`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/app/(app)/lists/%5Bid%5D/compare/CompareClient.tsx) | The comparison screen (React client component). Domain-agnostic: it takes the items and a `compare` function as props. It already serves two features in Domata (Lists and To-do). | **Copy and adapt.** Depends on Ant Design (`Alert`, `Button`, `Empty`, `App.useApp`) and `next/link`. Swap those for the new app's UI kit if it differs. |
| 4 | [`lib/actionResult.ts`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/lib/actionResult.ts) | The `{ ok: true, ... } \| { ok: false, error }` result type that `CompareClient` expects back from `compare`, plus `attempt()` / `UserError`. | **Copy** if the new app uses Next.js server actions; otherwise any equivalent result type works. |
| 5 | [`app/(app)/todo/actions.ts`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/app/(app)/todo/actions.ts) — `recordTodoComparisonAction`, `reorderTodosAction`, `addTodoAction` | Server side of the **hybrid model** (drag and compare both work, ratings stay in step with the order). **Recommended template — see section 5.** | **Reimplement** for the movie schema. |
| 6 | [`lib/todo.ts`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/lib/todo.ts) — `RANK_GAP`, `ratingsInOrder` | The helper that turns a dragged order back into ratings. | **Copy those two exports.** |
| 7 | [`app/(app)/lists/actions.ts`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/app/(app)/lists/actions.ts) — `recordComparisonAction`, `setSortModeAction`, `reorderItemsAction` | Server side of the **mode-switch model** used by Lists (a list is either manual or pairwise). | Read for contrast; only use if you pick that model. |
| 8 | [`app/(app)/lists/[id]/compare/page.tsx`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/app/(app)/lists/%5Bid%5D/compare/page.tsx) and [`app/(app)/todo/prioritize/page.tsx`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/app/(app)/todo/prioritize/page.tsx) | The two server pages that load items and render `CompareClient`. Show how to wire it up. | Pattern only. |
| 9 | [`tests/actions/listCompare.test.ts`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/tests/actions/listCompare.test.ts), [`tests/components/CompareClient.test.tsx`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/tests/components/CompareClient.test.tsx), [`tests/actions/listSortMode.test.ts`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/tests/actions/listSortMode.test.ts) | Tests for the server action and the screen. | Use as the checklist for the new app's tests. |

Domata's stack, for context: Next.js 16 (App Router, server actions), React 19, Prisma 5 + Postgres, Ant Design 6, Vitest. If the movie app uses the same stack, most of this transfers almost line for line.

---

## 3. Data model

Each rankable record (a movie, or a movie's entry in a user's ranking) needs three fields:

| Field | Type | Default | Purpose |
|---|---|---|---|
| `position` | integer | appended to the end (`max(position) + 1`) | **The single source of truth for display order.** 0 = top. The UI only ever sorts by this. |
| `rating` | float | `1500` | Elo rating. Only meaningful relative to other items **in the same ranking**. Never compare ratings across rankings. |
| `comparisonCount` | integer | `0` | How many comparisons this item has been in. Drives pair selection. |

Domata's Prisma definition (from `ListItem` in [`prisma/schema.prisma`](https://github.com/technichor/home-management-app/blob/76d8ec6ba57fd9aed07844168af1896bce41d2eb/prisma/schema.prisma)):

```prisma
position        Int
rating          Float @default(1500)
comparisonCount Int   @default(0)
```

**Scoping rule:** ratings belong to one ranked collection (in Domata, one list). For a movie app, decide what that collection is — most likely "one user's ranking" or "one user's list" — and put these three fields on the join record for that scope (for example `UserMovie` or `ListEntry`), **not** on the shared `Movie` record. Otherwise two users' rankings would overwrite each other.

---

## 4. The algorithm, step by step

### 4.1 Elo math (`lib/elo.ts`)

```ts
export const ELO_K = 32;
export const DEFAULT_RATING = 1500;
export type ComparisonOutcome = "A" | "B" | "EQUAL";

expectedScore(rA, rB) = 1 / (1 + 10 ** ((rB - rA) / 400))

updateRatings(rA, rB, outcome):
  sA = outcome === "A" ? 1 : outcome === "B" ? 0 : 0.5
  eA = expectedScore(rA, rB)
  newA = rA + K * (sA - eA)
  newB = rB + K * ((1 - sA) - (1 - eA))
```

Properties the tests lock in:
- Two items at 1500: the winner goes to 1516 and the loser to 1484.
- "About equal" between equal ratings changes nothing; between unequal ratings it pulls them toward each other.
- The update is zero-sum: `newA + newB === rA + rB`. So the average rating of a collection stays at 1500, and a new item at 1500 lands mid-pack once it's compared.
- K = 32 was chosen on purpose: any one collection only gets a few dozen comparisons, so fast movement matters more than precision.

### 4.2 Pair selection (`pickPair(items, lastPair, rand)`)

Runs **on the client**, using the in-memory item list. It's stateless apart from `lastPair`.

1. Fewer than 2 items → `null` (the screen shows an empty state).
2. Find the minimum `comparisonCount`. Collect every item with that count ("least compared").
3. Rotate that group from a random start index (`rand` can be injected for tests), so ties don't always start with the same item.
4. For each candidate `a` in that order: sort every other item by `|rating − a.rating|`, excluding the exact pair just shown (`lastPair`, in either order). Among the equally closest, prefer the lowest `comparisonCount`. Return `[a, thatItem]`.
5. If the only possible pair is the one just shown (exactly two items), allow the repeat.

Why: under-compared items get covered first, and close ratings are the comparisons whose answers you can't predict — so each answer tells you the most.

### 4.3 Recording one answer (server)

Inside **one database transaction**:
1. Validate: the two ids are different; `outcome` is one of `A`, `B`, `EQUAL`; both items exist and belong to this collection; the caller may edit it.
2. Load both items' **current** ratings from the database (not from the client), then `updateRatings`.
3. Write both new ratings and `comparisonCount: { increment: 1 }` on both.
4. Re-sort: load every item in the collection ordered by `position` ascending, then do a **stable** sort by `rating` descending (equal ratings keep their current relative order). Write `position = index` only to rows whose position actually changed.
5. Return `{ ok: true, a: newA, b: newB }`.

Reference: `recordTodoComparisonAction` in `app/(app)/todo/actions.ts` (lines ~161–184) and `recordComparisonAction` in `app/(app)/lists/actions.ts` (lines ~216–262).

### 4.4 The comparison screen (`CompareClient`)

Props: `items` (`id`, `text`, `detail` — a second line, `rating`, `comparisonCount`), `compare(aId, bId, outcome)`, `backHref`, `backLabel`.

- Heading "Which matters more?" (for movies, change it to something like "Which do you like more?"). Two large clickable cards (A and B), then **About equal**, **Skip this pair**, and **Done** (links back).
- On an answer: disable the buttons → call `compare` → on success, update both items locally (new ratings, count + 1), pick the next pair with `pickPair(updated, [a.id, b.id])`, and add one to the session counter. On `{ ok: false }` or a thrown error, show the message and **stay on the same pair**.
- **Skip** picks a new pair without recording anything or calling the server.
- A banner says the user can stop any time, and after the first answer it counts answers and confirms the list has already been re-sorted.
- Fewer than two items → empty state with a back button.

There is no "session" object anywhere. Every answer is saved and re-sorted immediately, which is what makes "stop at any time" safe.

---

## 5. Two ways Domata combines this with drag-and-drop — pick one

Domata ships both. They differ in what happens when the user also drags items by hand.

### Model A — Mode switch (Domata **Lists**)
- Each list has `sortMode: MANUAL | PAIRWISE` (enum on the list).
- MANUAL: drag-and-drop on; the Prioritize button is hidden; the server rejects comparisons.
- PAIRWISE: dragging off (the server rejects reorders); Prioritize on.
- Switching to PAIRWISE keeps the current `position` order but **resets every item to rating 1500 and count 0** (`setSortModeAction`). Switching back to MANUAL leaves the fields alone, but they're treated as discarded. A confirm dialog explains this.
- A new item gets rating 1500 and is appended at the bottom. It stays there until the next answer re-sorts the list, then jumps to about the middle.
- Note: this model diverged from the original spec, which said ratings should carry over and a ranked list should stay draggable.

### Model B — Hybrid, ratings kept in step with the order (Domata **To-do**) ← recommended
- No mode switch. Drag and compare both work at any time.
- **Drag:** the client sends the full ordered list of ids. The server validates it's exactly the current set, then writes `position = index` **and** rewrites every rating with `ratingsInOrder(n)`: the top item gets `1500 + RANK_GAP × (n − 1)`, each next item gets `RANK_GAP` (24) less, and the bottom item gets 1500. That way the next comparison session starts from the order the user dragged instead of fighting it.
- **Compare:** same as 4.3.
- **New item:** appended at the bottom with `rating = (lowest-ranked item's rating) − RANK_GAP`, so it stays consistent with its position (no jump).
- Only the active set is ranked: To-do re-sorts and ranks only unchecked items. For movies, the equivalent might be "watched" vs. "watchlist" — decide which movies take part.

**Why B for a movie app:** people will want to drag a new favorite near the top by hand and then fine-tune with comparisons. Model A makes them choose one or the other and throws away their ratings when they switch.

---

## 6. Edge cases and rules to keep

- Validate on the server: two different ids, a known outcome, both items in this collection, the caller has edit rights. Never trust ratings sent by the client — read them inside the transaction.
- Use a stable sort when re-sorting so ties don't shuffle.
- Write only the positions that changed (cheap on big lists).
- Reorder endpoint: reject an id list that isn't exactly the current set (catches concurrent edits). Domata's message: "The list changed while you were moving things. Try again."
- Deleting an item needs no rating work; gaps in `position` don't matter because the UI just sorts by it.
- Bulk import (CSV and similar): append at the end with defaults (Model A) or below the last item (Model B).
- Domata Lists quirk to **avoid**: the compare page only shows unchecked items, but the re-sort includes checked items too. In the new app, make the set you compare and the set you re-sort the same.

---

## 7. Tests to bring over (all exist in Domata)

- Math: equal ratings → ±16; symmetric for B; "equal" at equal ratings changes nothing; "equal" pulls unequal ratings together; total is conserved; `expectedScore(1700, 1500) ≈ 0.76`.
- `pickPair`: null below 2 items; starts from a least-compared item; pairs with the closest rating; doesn't repeat the last pair when there's another option; allows the repeat with exactly 2 items.
- Server action: updates both ratings and counts and returns them; rewrites positions by rating descending; rejects self-comparison, unknown outcomes, items from another collection, and another user's collection.
- Screen: empty state under 2 items; A, B and Equal each call `compare` with the right outcome; moves to a different pair after an answer; Skip records nothing; on `{ ok:false }` or an exception, shows the error and keeps the pair; Done links back.
- Model B only: dragging rewrites ratings in order with `RANK_GAP` spacing; a new item gets the last rating − `RANK_GAP`.

---

## 8. Suggested first prompt for the new app's Claude

> Read `docs/elo-pairwise-ranking-reuse-brief.md` (this file). Then fetch and copy `lib/elo.ts` and `tests/lib/elo.test.ts` verbatim from github.com/technichor/home-management-app at commit 76d8ec6ba57fd9aed07844168af1896bce41d2eb. Add `position`, `rating` (default 1500) and `comparisonCount` (default 0) to [the per-user movie ranking record]. Implement Model B (hybrid): a `recordComparison` action, a `reorder` action that rewrites ratings with `ratingsInOrder`/`RANK_GAP`, and appending new items at last rating − `RANK_GAP`, following `app/(app)/todo/actions.ts`. Port `CompareClient.tsx` as the comparison screen, worded for movies. Port the tests listed in section 7. Don't change the Elo constants.
