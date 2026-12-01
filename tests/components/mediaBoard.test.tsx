// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";

const router = { refresh: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(app)/media/actions", () => ({ moveRankingEntriesAction: vi.fn(), restoreRankingEntriesAction: vi.fn(), rebuildRankingAction: vi.fn() }));
vi.mock("@/app/(app)/media/listActions", () => ({ saveTopAsListAction: vi.fn() }));
// Drags are driven through the handler dnd-kit gives DndContext; the rest of dnd-kit stays real.
const dnd = vi.hoisted(() => ({ onDragEnd: null as null | ((e: unknown) => void) }));
vi.mock("@dnd-kit/core", async (orig) => {
  const real = await orig<typeof import("@dnd-kit/core")>();
  return { ...real, DndContext: (p: any) => ((dnd.onDragEnd = p.onDragEnd), <real.DndContext {...p} />) };
});
// jsdom has no layout, so the virtualizer is told the scroll box is tall enough to show every row.
const virtual = vi.hoisted(() => ({ scrollToIndex: vi.fn() }));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count, estimateSize, getScrollElement }: { count: number; estimateSize: () => number; getScrollElement: () => Element | null }) => ({
    scrollElement: getScrollElement(),
    getTotalSize: () => count * estimateSize(),
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * estimateSize(), key: index })),
    scrollToIndex: virtual.scrollToIndex,
  }),
}));

import BoardClient, { matchesOwned, type BoardRow } from "@/app/(app)/media/[type]/rank/BoardClient";
import { moveRankingEntriesAction, rebuildRankingAction, restoreRankingEntriesAction } from "@/app/(app)/media/actions";
import { saveTopAsListAction } from "@/app/(app)/media/listActions";

// Love it: 1, 2; Like it: 3, 4; It's fine: 5, 6. Entry e<n> is movie m<n>.
const row = (n: number, over: Partial<BoardRow> = {}): BoardRow => ({
  id: `e${n}`, itemId: `m${n}`, title: `Movie ${n}`, year: 1990 + n, posterPath: null, tier: n <= 2 ? "LOVE" : n <= 4 ? "LIKE" : "OKAY",
  rtCriticScore: n === 1 ? 91 : null, metascore: null, imdbRating: null,
  owned: n === 1 ? { ownedOn: ["DISC"], bestFormat: "UHD_BLURAY" } : n === 2 ? { ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" } : null, ...over,
});
const rows = Array.from({ length: 6 }, (_, i) => row(i + 1));
const board = (items = rows, version = 3) => (
  <App>
    <BoardClient type="MOVIE" slug="movies" items={items} version={version} />
  </App>
);
const setup = (items = rows, version = 3) => render(board(items, version));

const titles = () => [...document.querySelectorAll(".media-ranking-title")].map((e) => e.firstChild?.textContent);
const ranks = () => [...document.querySelectorAll(".media-board [role=option] .media-ranking-rank")].map((e) => e.textContent);
/** The board as "title:tier" (first letter of the tier), top first. */
const shown = () => [...document.querySelectorAll<HTMLElement>("[role=option]")].map((e) => e.getAttribute("aria-label"));
const list = () => screen.getByRole("listbox", { name: "My ranking" });
const option = (n: number) => screen.getByRole("option", { name: new RegExp(`Movie ${n}$`) });
const key = (k: string, extra: object = {}) => fireEvent.keyDown(list(), { key: k, ...extra });
const choose = async (label: string, optionText: string) => {
  await userEvent.click(screen.getByRole("combobox", { name: label }));
  await userEvent.click((await screen.findAllByTitle(optionText)).at(-1)!);
};
const drag = (active: string, over: string | null) => act(() => dnd.onDragEnd!({ active: { id: active }, over: over === null ? null : { id: over } }));
const menu = async (n: number, item: string) => {
  await userEvent.click(screen.getByRole("button", { name: `Move Movie ${n}` }));
  await userEvent.click((await screen.findAllByRole("menuitem", { name: item })).at(-1)!);
};

let version = 3;
beforeEach(() => {
  vi.clearAllMocks();
  version = 3;
  vi.mocked(moveRankingEntriesAction).mockImplementation(async () => ({ ok: true, version: ++version }));
  vi.mocked(restoreRankingEntriesAction).mockImplementation(async () => ({ ok: true, version: ++version }));
});

describe("BoardClient: showing the ranking", () => {
  it("says the ranking is empty until something is sorted, and offers sorting", () => {
    setup([]);
    expect(screen.getByText(/Your ranking is empty. Sort some movies into Love it/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sort movies" })).toHaveAttribute("href", "/media/movies/rank/sort");
  });

  it("one list in tier sections, with ranks running on across them, year, critic score and ownership", () => {
    setup();
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 3", "Movie 4", "Movie 5", "Movie 6"]);
    expect(ranks()).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(screen.getByRole("button", { name: /Love it \(2\)/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /Like it \(2\)/ })).toBeInTheDocument();
    expect(screen.getByText("#3–4")).toBeInTheDocument();
    expect(screen.getByText("1991 · RT 91%")).toBeInTheDocument();
    expect(screen.getByText("4K disc")).toBeInTheDocument();
    expect(screen.getByText("All (6)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Fine-tune/ })).toHaveAttribute("href", "/media/movies/rank/compare");
  });

  it("an empty tier still has its header (to drop into), without a range", () => {
    setup(rows.filter((r) => r.tier !== "LIKE"));
    expect(screen.getByRole("button", { name: /Like it \(0\)/ })).toBeInTheDocument();
    // Only Love it (#1–2) and It's fine (#3–4) show a range.
    expect(screen.getAllByText(/^#\d+–\d+$/).map((e) => e.textContent)).toEqual(["#1–2", "#3–4"]);
  });

  it("collapses and opens a section", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /Like it/ }));
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 5", "Movie 6"]);
    expect(ranks()).toEqual(["1", "2", "5", "6"]);
    expect(screen.getByRole("button", { name: /Like it/ })).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(screen.getByRole("button", { name: /Like it/ }));
    expect(titles()).toHaveLength(6);
  });

  it("takes a fresh order from the server", () => {
    const { rerender } = setup();
    rerender(board([row(2), row(1), ...rows.slice(2)], 9));
    expect(titles()[0]).toBe("Movie 2");
  });

  it("matchesOwned: owned, not owned, upgrades (owned without a 4K disc), or any", () => {
    const disc = { ownedOn: ["DISC" as const], bestFormat: "BLURAY" as const };
    expect([matchesOwned(disc, "yes"), matchesOwned(null, "yes"), matchesOwned(null, "no"), matchesOwned(disc, "upgrades"), matchesOwned(null, "")]).toEqual([true, false, true, true, true]);
  });
});

describe("BoardClient: dragging", () => {
  it("drags down onto a row (lands after it) and up onto one (lands before it), saving only the move with the version", async () => {
    setup();
    drag("e1", "e2");
    expect(titles().slice(0, 2)).toEqual(["Movie 2", "Movie 1"]);
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledWith("movies", ["e1"], 1, "LOVE", 3));
    drag("e6", "e5");
    expect(titles().slice(4)).toEqual(["Movie 6", "Movie 5"]);
    // The second save goes with the version the first one returned.
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenLastCalledWith("movies", ["e6"], 4, "OKAY", 4));
  });

  it("dropped in another section, a movie takes that tier", async () => {
    setup();
    drag("e5", "e2");
    expect(shown().slice(0, 3)).toEqual(["#1 Movie 1", "#2 Movie 5", "#3 Movie 2"]);
    expect(within(screen.getByRole("button", { name: /Love it/ })).getByText(/Love it \(3\)/)).toBeInTheDocument();
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledWith("movies", ["e5"], 1, "LOVE", 3));
    expect(await screen.findByText(/Moved Movie 5 to #2 \(Love it\)\./)).toBeInTheDocument();
  });

  it("onto a header: down to an open one is the top of that tier; up to one is the bottom of the tier above", async () => {
    setup();
    drag("e1", "tier:LIKE");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledWith("movies", ["e1"], 1, "LIKE", 3));
    expect(titles()).toEqual(["Movie 2", "Movie 1", "Movie 3", "Movie 4", "Movie 5", "Movie 6"]);
    drag("e6", "tier:OKAY");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenLastCalledWith("movies", ["e6"], 4, "LIKE", 4));
  });

  it("onto a collapsed header: the top of that tier, staying hidden", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /Like it/ }));
    drag("e6", "tier:LIKE");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledWith("movies", ["e6"], 2, "LIKE", 3));
    expect(screen.getByRole("button", { name: /Like it \(3\)/ })).toHaveAttribute("aria-expanded", "false");
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 5"]);
  });

  it("a drop in place, nowhere, inside the picked block, or where it already is saves nothing", async () => {
    setup();
    drag("e2", "e2");
    drag("e2", null);
    fireEvent.click(option(1));
    fireEvent.click(option(2), { ctrlKey: true });
    drag("e1", "e2");
    // Up onto the Love it header: the top of Love it, where Movie 1 already is.
    drag("e1", "tier:LOVE");
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 3", "Movie 4", "Movie 5", "Movie 6"]);
    expect(moveRankingEntriesAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("BoardClient: picking several", () => {
  it("click picks one, Ctrl/Cmd-click adds or removes, Shift-click picks a range", async () => {
    setup();
    fireEvent.click(option(2));
    expect(option(2)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Movie 2 picked.")).toBeInTheDocument();
    fireEvent.click(option(5), { metaKey: true });
    expect(screen.getByText("2 movies picked.")).toBeInTheDocument();
    fireEvent.click(option(5), { ctrlKey: true });
    expect(option(5)).toHaveAttribute("aria-selected", "false");
    // The range runs from the last movie clicked (5) to the one Shift-clicked.
    fireEvent.click(option(3), { shiftKey: true });
    expect([2, 3, 4, 5].map((n) => option(n).getAttribute("aria-selected"))).toEqual(["false", "true", "true", "true"]);
    fireEvent.click(option(2));
    fireEvent.click(option(4), { shiftKey: true });
    expect([1, 2, 3, 4, 5].map((n) => option(n).getAttribute("aria-selected"))).toEqual(["false", "true", "true", "true", "false"]);
    key("Escape");
    expect(screen.queryByText(/picked/)).toBeNull();
  });

  it("Shift-click with nothing picked before picks just that one", () => {
    setup();
    fireEvent.click(option(3), { shiftKey: true });
    expect(screen.getByText("Movie 3 picked.")).toBeInTheDocument();
  });

  it("Shift-click from a movie now hidden picks just the one clicked", async () => {
    setup();
    fireEvent.click(option(3));
    await userEvent.click(screen.getByRole("button", { name: /Like it/ }));
    fireEvent.click(option(5), { shiftKey: true });
    expect(screen.getByText("Movie 5 picked.")).toBeInTheDocument();
  });

  it("dragging a picked movie moves the whole block, in its own order; an unpicked one moves alone", async () => {
    setup();
    fireEvent.click(option(5));
    fireEvent.click(option(2), { ctrlKey: true });
    drag("e5", "e1");
    expect(shown()).toEqual(["#1 Movie 2", "#2 Movie 5", "#3 Movie 1", "#4 Movie 3", "#5 Movie 4", "#6 Movie 6"]);
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledWith("movies", ["e2", "e5"], 0, "LOVE", 3));
    expect(await screen.findByText(/Moved 2 movies to #1\./)).toBeInTheDocument();
    drag("e6", "e3");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenLastCalledWith("movies", ["e6"], 3, "LIKE", 4));
  });
});

describe("BoardClient: keys and Move to #", () => {
  it("↑/↓ moves one place (crossing into a tier is a place), Shift ten, Home and End the ends", async () => {
    setup();
    fireEvent.click(option(3));
    key("ArrowUp");
    expect(shown()[2]).toBe("#3 Movie 3");
    expect(screen.getByRole("button", { name: /Love it \(3\)/ })).toBeInTheDocument();
    key("ArrowUp");
    expect(shown()[1]).toBe("#2 Movie 3");
    key("ArrowDown", { shiftKey: true });
    expect(shown()[5]).toBe("#6 Movie 3");
    key("Home");
    expect(shown()[0]).toBe("#1 Movie 3");
    key("End");
    expect(shown()[5]).toBe("#6 Movie 3");
    key("ArrowUp", { shiftKey: true });
    expect(shown()[0]).toBe("#1 Movie 3");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledTimes(6));
    expect(vi.mocked(moveRankingEntriesAction).mock.calls.map((c) => [c[2], c[3], c[4]])).toEqual([
      [2, "LOVE", 3],
      [1, "LOVE", 4],
      [5, "OKAY", 5],
      [0, "LOVE", 6],
      [5, "OKAY", 7],
      [0, "LOVE", 8],
    ]);
    expect(virtual.scrollToIndex).toHaveBeenCalled();
  });

  it("type a rank then Enter (Backspace fixes a digit); keys do nothing with nothing picked, or other keys", async () => {
    setup();
    key("ArrowDown");
    key("5");
    fireEvent.click(option(1));
    key("x");
    key("Enter");
    key("5");
    key("9");
    expect(screen.getByText("Move to #59, then Enter")).toBeInTheDocument();
    key("Backspace");
    key("Enter");
    expect(shown()[4]).toBe("#5 Movie 1");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledWith("movies", ["e1"], 4, "OKAY", 3));
    expect(moveRankingEntriesAction).toHaveBeenCalledTimes(1);
  });

  it("a move by keys into a collapsed section opens it, so the movie stays in sight", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /It's fine/ }));
    fireEvent.click(option(1));
    key("End");
    expect(screen.getByRole("button", { name: /It's fine \(3\)/ })).toHaveAttribute("aria-expanded", "true");
    expect(titles().at(-1)).toBe("Movie 1");
  });

  it("Move to # moves the picked movies there", async () => {
    setup();
    fireEvent.click(option(6));
    const to = screen.getByRole("spinbutton", { name: "Move to rank" });
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
    await userEvent.type(to, "2");
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(shown()[1]).toBe("#2 Movie 6");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledWith("movies", ["e6"], 1, "LOVE", 3));
    await userEvent.type(to, "6{Enter}");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenLastCalledWith("movies", ["e6"], 5, "OKAY", 4));
    fireEvent.keyDown(to, { key: "Enter" });
    expect(moveRankingEntriesAction).toHaveBeenCalledTimes(2);
  });

  it("keys, Move to # and a drag to the same place give the same order", async () => {
    const results: (string | null)[][] = [];
    for (const how of ["drag", "keys", "rank"]) {
      const { unmount } = setup();
      if (how === "drag") drag("e4", "e2");
      else {
        fireEvent.click(option(4));
        if (how === "keys") ["ArrowUp", "ArrowUp", "ArrowUp"].forEach((k) => key(k));
        else ["2", "Enter"].forEach((k) => key(k));
      }
      results.push(shown());
      unmount();
    }
    expect(results[0]).toEqual(["#1 Movie 1", "#2 Movie 4", "#3 Movie 2", "#4 Movie 3", "#5 Movie 5", "#6 Movie 6"]);
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });
});

describe("BoardClient: the row menu", () => {
  it("top or bottom of its tier, up or down ten", async () => {
    setup();
    await menu(4, "Top of Like it");
    expect(titles().slice(2, 4)).toEqual(["Movie 4", "Movie 3"]);
    await menu(4, "Bottom of Like it");
    expect(titles().slice(2, 4)).toEqual(["Movie 3", "Movie 4"]);
    await menu(4, "Up 10");
    expect(titles()[0]).toBe("Movie 4");
    await menu(4, "Down 10");
    expect(titles()[5]).toBe("Movie 4");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledTimes(4));
  });

  it("another tier: a higher one's bottom, a lower one's top; its own tier is off", async () => {
    setup();
    await menu(4, "Love it");
    expect(shown()[2]).toBe("#3 Movie 4");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledWith("movies", ["e4"], 2, "LOVE", 3));
    await menu(1, "It's fine");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenLastCalledWith("movies", ["e1"], 3, "OKAY", 4));
    await userEvent.click(screen.getByRole("button", { name: "Move Movie 2" }));
    expect((await screen.findAllByRole("menuitem", { name: "Love it" })).at(-1)).toHaveAttribute("aria-disabled", "true");
  });

  it("Not for me and Haven't seen take it off the board, with Undo", async () => {
    setup();
    fireEvent.click(option(2));
    await menu(2, "Not for me");
    expect(titles()).not.toContain("Movie 2");
    expect(screen.queryByText(/picked/)).toBeNull();
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledWith("movies", ["e2"], null, "NOT_FOR_ME", 3));
    expect(await screen.findByText(/Movie 2: Not for me\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 3", "Movie 4", "Movie 5", "Movie 6"]);
    await waitFor(() => expect(restoreRankingEntriesAction).toHaveBeenCalledWith("movies", [{ entryId: "e2", position: 1, tier: "LOVE" }], 4));
    fireEvent.click(option(5));
    fireEvent.click(option(6), { ctrlKey: true });
    await menu(6, "Haven't seen it");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenLastCalledWith("movies", ["e5", "e6"], null, "NOT_SEEN", 5));
    expect(await screen.findByText(/2 movies: Haven't seen it\./)).toBeInTheDocument();
  });
});

describe("BoardClient: Undo and failed saves", () => {
  it("Undo puts a moved block back where it was, tiers included", async () => {
    setup();
    fireEvent.click(option(5));
    fireEvent.click(option(2), { ctrlKey: true });
    drag("e5", "e1");
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(shown()).toEqual(["#1 Movie 1", "#2 Movie 2", "#3 Movie 3", "#4 Movie 4", "#5 Movie 5", "#6 Movie 6"]);
    expect(screen.getByRole("button", { name: /Like it \(2\)/ })).toBeInTheDocument();
    await waitFor(() =>
      expect(restoreRankingEntriesAction).toHaveBeenCalledWith(
        "movies",
        [
          { entryId: "e2", position: 1, tier: "LOVE" },
          { entryId: "e5", position: 4, tier: "OKAY" },
        ],
        4
      )
    );
  });

  it("says when a move can't be undone any more (the order changed under it)", async () => {
    const { rerender } = setup();
    drag("e6", "e1");
    const undo = await screen.findByRole("button", { name: "Undo" });
    // A fresh, shorter order from the server: Movie 6's old place (#6) isn't there any more.
    rerender(board([row(6, { tier: "LOVE" }), row(1), row(2)], 8));
    await userEvent.click(undo);
    expect(await screen.findByText("That can't be undone now.")).toBeInTheDocument();
    expect(restoreRankingEntriesAction).not.toHaveBeenCalled();
  });

  it("a refused save puts back the last saved order, says why, and drops the moves queued after it", async () => {
    let refuse!: (r: { ok: false; error: string }) => void;
    vi.mocked(moveRankingEntriesAction).mockImplementationOnce(() => new Promise((r) => (refuse = r)));
    setup();
    drag("e6", "e1");
    drag("e5", "e1");
    expect(titles().slice(0, 2)).toEqual(["Movie 6", "Movie 5"]);
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenCalledTimes(1));
    await act(async () => refuse({ ok: false, error: "Your ranking changed in another window. Reload and try again." }));
    expect(await screen.findByText("Your ranking changed in another window. Reload and try again.")).toBeInTheDocument();
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 3", "Movie 4", "Movie 5", "Movie 6"]);
    expect(moveRankingEntriesAction).toHaveBeenCalledTimes(1);
  });

  it("a save that fails outright is put back too", async () => {
    vi.mocked(moveRankingEntriesAction).mockRejectedValueOnce(new Error("network"));
    setup();
    drag("e6", "e1");
    expect(await screen.findByText("Something went wrong, so that move wasn't saved.")).toBeInTheDocument();
    expect(titles()[0]).toBe("Movie 1");
    // Later moves start again from there.
    drag("e2", "e1");
    await waitFor(() => expect(moveRankingEntriesAction).toHaveBeenLastCalledWith("movies", ["e2"], 0, "LOVE", 3));
  });
});

describe("BoardClient: finding, views, filters", () => {
  it("search jumps to a movie: opens its section, leaves a view that hides it, picks it and lights it up", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /It's fine/ }));
    await userEvent.click(screen.getByText("Top 100"));
    const n = screen.getByRole("spinbutton", { name: "How many" });
    await userEvent.clear(n);
    await userEvent.type(n, "2");
    await choose("Owned", "Owned");
    await userEvent.type(screen.getByRole("combobox", { name: "Find a movie" }), "movie 6");
    await userEvent.click(await screen.findByTitle("#6 Movie 6 (1996)"));
    expect(screen.getByText("All (6)").closest(".ant-segmented-item")).toHaveClass("ant-segmented-item-selected");
    expect(option(6)).toHaveAttribute("aria-selected", "true");
    expect(option(6)).toHaveAttribute("data-highlight", "true");
    expect(screen.getByRole("combobox", { name: "Find a movie" })).toHaveValue("");
    await waitFor(() => expect(virtual.scrollToIndex).toHaveBeenCalledWith(8, { align: "auto" }));
    fireEvent.click(option(1));
    expect(option(6)).not.toHaveAttribute("data-highlight");
  });

  it("a movie moved out of the Top N view isn't followed; a movie with no year is found by title alone", async () => {
    setup([...rows.slice(0, 5), row(6, { year: null })]);
    await userEvent.click(screen.getByText("Top 100"));
    const n = screen.getByRole("spinbutton", { name: "How many" });
    await userEvent.clear(n);
    await userEvent.type(n, "3");
    fireEvent.click(option(1));
    virtual.scrollToIndex.mockClear();
    key("End");
    expect(titles()).toEqual(["Movie 2", "Movie 3", "Movie 4"]);
    expect(virtual.scrollToIndex).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole("combobox", { name: "Find a movie" }), "Movie 6");
    expect(await screen.findByTitle("#5 Movie 6")).toBeInTheDocument();
  });

  it("search inside the view keeps it", async () => {
    setup();
    await userEvent.click(screen.getByText("Top 100"));
    await userEvent.type(screen.getByRole("combobox", { name: "Find a movie" }), "Movie 1");
    await userEvent.click(await screen.findByTitle("#1 Movie 1 (1991)"));
    expect(screen.getByRole("spinbutton", { name: "How many" })).toBeInTheDocument();
  });

  it("the Top N view shows the first N (still movable) and exports them", async () => {
    setup();
    await userEvent.click(screen.getByText("Top 100"));
    const n = screen.getByRole("spinbutton", { name: "How many" });
    await userEvent.clear(n);
    await userEvent.type(n, "3");
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 3"]);
    expect(screen.getByRole("button", { name: "Drag Movie 1" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Export top 3/ })).toHaveAttribute("href", "/media/movies/rank/export?top=3");
    await userEvent.clear(n);
    expect(screen.getByRole("link", { name: /Export top 100/ })).toBeInTheDocument();
    await userEvent.click(screen.getByText("All (6)"));
    expect(screen.queryByRole("spinbutton", { name: "How many" })).toBeNull();
  });

  it("filters by decade and ownership, keeping the real ranks, with moving off while filtered", async () => {
    setup([...rows, row(7, { year: null, tier: "OKAY" })]);
    await choose("Owned", "Upgrades (no 4K disc)");
    expect(titles()).toEqual(["Movie 2"]);
    expect(ranks()).toEqual(["2"]);
    expect(screen.getByText("Showing 1 movie. Clear the filters to move them.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Drag|^Move Movie/ })).toBeNull();
    fireEvent.click(option(2));
    key("ArrowDown");
    expect(moveRankingEntriesAction).not.toHaveBeenCalled();
    await choose("Owned", "Not owned");
    expect(titles()).toHaveLength(5);
    await choose("Owned", "Owned or not");
    await choose("Decade", "2000s");
    expect(screen.getByText("Showing 0 movies. Clear the filters to move them.")).toBeInTheDocument();
    await choose("Decade", "1990s");
    expect(titles()).toHaveLength(6);
    await choose("Decade", "Any decade");
    expect(titles()).toHaveLength(7);
  });

  it("saves the top N as a list named for the month, and opens it; says why when it can't", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T12:00:00"));
    vi.mocked(saveTopAsListAction).mockResolvedValueOnce({ ok: false, error: "Your ranking is empty" }).mockResolvedValueOnce({ ok: true, id: "top" });
    setup();
    await userEvent.click(screen.getByText("Top 100"));
    await userEvent.click(screen.getByRole("button", { name: "Save as list" }));
    expect(await screen.findByText("Your ranking is empty")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save as list" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/lists/top"));
    expect(saveTopAsListAction).toHaveBeenCalledWith("movies", 100, "My top 100 (Nov 2026)");
    vi.useRealTimers();
  });

  it("rebuilds each tier from critic scores after asking", async () => {
    vi.mocked(rebuildRankingAction).mockResolvedValue({ ok: true });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Rebuild from scores" }));
    const confirm = await screen.findByRole("tooltip");
    expect(within(confirm).getByText(/Your moves and comparisons within each tier are lost/)).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole("button", { name: "Rebuild" }));
    expect(await screen.findByText("Your ranking is back in tier and critic-score order.")).toBeInTheDocument();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("says why the order couldn't be rebuilt", async () => {
    vi.mocked(rebuildRankingAction).mockResolvedValue({ ok: false, error: "Try again" });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Rebuild from scores" }));
    await userEvent.click(within(await screen.findByRole("tooltip")).getByRole("button", { name: "Rebuild" }));
    expect(await screen.findByText("Try again")).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
