// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";

const router = { refresh: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(app)/media/actions", () => ({ reorderRankingAction: vi.fn(), rebuildRankingAction: vi.fn() }));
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

import RankingListClient, { type RankingRow } from "@/app/(app)/media/[type]/rank/list/RankingListClient";
import { rebuildRankingAction, reorderRankingAction } from "@/app/(app)/media/actions";
import { saveTopAsListAction } from "@/app/(app)/media/listActions";

const row = (n: number, over: Partial<RankingRow> = {}): RankingRow => ({
  id: `m${n}`, title: `Movie ${n}`, year: 1990 + n, posterPath: null, tier: n <= 2 ? "LOVE" : n <= 4 ? "LIKE" : "OKAY", rtCriticScore: n === 1 ? 91 : null, metascore: null, imdbRating: null,
  owned: n === 1 ? { ownedOn: ["DISC"], bestFormat: "UHD_BLURAY" } : n === 2 ? { ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" } : null, ...over,
});
const rows = Array.from({ length: 6 }, (_, i) => row(i + 1));
const setup = (items = rows) =>
  render(
    <App>
      <RankingListClient type="MOVIE" slug="movies" items={items} />
    </App>
  );
const titles = () => [...document.querySelectorAll(".media-ranking-title")].map((e) => e.firstChild?.textContent);
const ranks = () => [...document.querySelectorAll(".media-ranking-rank")].map((e) => e.textContent);
const choose = async (label: string, option: string) => {
  await userEvent.click(screen.getByRole("combobox", { name: label }));
  await userEvent.click((await screen.findAllByTitle(option)).at(-1)!);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(reorderRankingAction).mockResolvedValue({ ok: true });
});

describe("RankingListClient", () => {
  it("says the ranking is empty until something is sorted", () => {
    setup([]);
    expect(screen.getByText(/Your ranking is empty. Sort some movies into Love it/)).toBeInTheDocument();
  });

  it("lists the ranking in order with rank, year, critic score and tier", () => {
    setup();
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 3", "Movie 4", "Movie 5", "Movie 6"]);
    expect(ranks()).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(screen.getByText("1991 · RT 91%")).toBeInTheDocument();
    expect(screen.getAllByText("Love it")).toHaveLength(2);
    expect(screen.getByText("All (6)")).toBeInTheDocument();
  });

  it("filters by tier and decade, keeping the real ranks, and turns dragging off while filtered", async () => {
    setup([...rows, row(7, { year: null })]);
    await choose("Tier", "Like it");
    expect(titles()).toEqual(["Movie 3", "Movie 4"]);
    expect(ranks()).toEqual(["3", "4"]);
    expect(screen.getByText("Showing 2. Clear the filters to drag.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Drag/ })).toBeNull();
    await choose("Tier", "Every tier");
    await choose("Decade", "2000s");
    expect(screen.getByText("Nothing matches these filters.")).toBeInTheDocument();
    await choose("Decade", "1990s");
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 3", "Movie 4", "Movie 5", "Movie 6"]);
  });

  it("the Top N view shows the first N and exports them", async () => {
    setup();
    await userEvent.click(screen.getByText("Top N"));
    const n = screen.getByRole("spinbutton", { name: "How many" });
    await userEvent.clear(n);
    await userEvent.type(n, "3");
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 3"]);
    expect(screen.getByRole("link", { name: /Export top 3/ })).toHaveAttribute("href", "/media/movies/rank/export?top=3");
    await userEvent.clear(n);
    expect(screen.getByRole("link", { name: /Export top 100/ })).toBeInTheDocument();
    await userEvent.click(screen.getByText("All (6)"));
    expect(screen.queryByRole("spinbutton", { name: "How many" })).toBeNull();
  });

  it("shows the household's ownership, and filters by it (upgrades = owned without a 4K disc)", async () => {
    setup();
    expect(screen.getByText("4K disc")).toBeInTheDocument();
    await choose("Owned", "Owned");
    expect(titles()).toEqual(["Movie 1", "Movie 2"]);
    await choose("Owned", "Upgrades (no 4K disc)");
    expect(titles()).toEqual(["Movie 2"]);
    await choose("Owned", "Not owned");
    expect(titles()).toEqual(["Movie 3", "Movie 4", "Movie 5", "Movie 6"]);
    expect(screen.getByText("Showing 4. Clear the filters to drag.")).toBeInTheDocument();
    await choose("Owned", "Owned or not");
    expect(titles()).toHaveLength(6);
  });

  it("saves the top N as a list named for the month, and opens it; says why when it can't", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T12:00:00"));
    vi.mocked(saveTopAsListAction).mockResolvedValueOnce({ ok: false, error: "Your ranking is empty" }).mockResolvedValueOnce({ ok: true, id: "top" });
    setup();
    await userEvent.click(screen.getByText("Top N"));
    await userEvent.click(screen.getByRole("button", { name: "Save as list" }));
    expect(await screen.findByText("Your ranking is empty")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save as list" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/lists/top"));
    expect(saveTopAsListAction).toHaveBeenCalledWith("movies", 100, "My top 100 (Nov 2026)");
    vi.useRealTimers();
  });

  it("jumps to a rank", async () => {
    setup();
    const jump = screen.getByRole("spinbutton", { name: "Jump to rank" });
    await userEvent.type(jump, "4{Enter}");
    expect(virtual.scrollToIndex).toHaveBeenCalledWith(3, { align: "start" });
    await userEvent.clear(jump);
    fireEvent.keyDown(jump, { key: "Enter" });
    expect(virtual.scrollToIndex).toHaveBeenCalledTimes(1);
  });

  it("jumping in a filtered view goes to the first shown at or after that rank, and past the end does nothing", async () => {
    setup();
    await choose("Tier", "It's fine");
    const jump = screen.getByRole("spinbutton", { name: "Jump to rank" });
    await userEvent.type(jump, "2{Enter}");
    expect(virtual.scrollToIndex).toHaveBeenLastCalledWith(0, { align: "start" });
    await userEvent.clear(jump);
    await userEvent.type(jump, "6{Enter}");
    expect(virtual.scrollToIndex).toHaveBeenLastCalledWith(1, { align: "start" });
    await choose("Tier", "Love it");
    await userEvent.clear(jump);
    await userEvent.type(jump, "5{Enter}");
    expect(virtual.scrollToIndex).toHaveBeenCalledTimes(2);
  });

  it("a drag saves the whole new order; a drop in place, or nowhere, saves nothing", async () => {
    setup();
    expect(screen.getByRole("button", { name: "Drag Movie 6" })).toBeInTheDocument();
    dnd.onDragEnd!({ active: { id: "m6" }, over: { id: "m1" } });
    await waitFor(() => expect(reorderRankingAction).toHaveBeenCalledWith("movies", ["m6", "m1", "m2", "m3", "m4", "m5"]));
    await waitFor(() => expect(titles()[0]).toBe("Movie 6"));
    dnd.onDragEnd!({ active: { id: "m2" }, over: { id: "m2" } });
    dnd.onDragEnd!({ active: { id: "m2" }, over: null });
    expect(reorderRankingAction).toHaveBeenCalledTimes(1);
  });

  it("puts a drag back and says why when it can't be saved", async () => {
    vi.mocked(reorderRankingAction).mockResolvedValue({ ok: false, error: "Your ranking changed while you were moving things. Try again." });
    setup();
    dnd.onDragEnd!({ active: { id: "m6" }, over: { id: "m1" } });
    expect(await screen.findByText("Your ranking changed while you were moving things. Try again.")).toBeInTheDocument();
    expect(titles()[0]).toBe("Movie 1");
  });

  it("takes a fresh order from the server", () => {
    const { rerender } = setup();
    rerender(
      <App>
        <RankingListClient type="MOVIE" slug="movies" items={[rows[5], ...rows.slice(0, 5)]} />
      </App>
    );
    expect(titles()[0]).toBe("Movie 6");
  });

  it("rebuilds the order from tiers after asking", async () => {
    vi.mocked(rebuildRankingAction).mockResolvedValue({ ok: true });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Rebuild order from tiers" }));
    const confirm = await screen.findByRole("tooltip");
    expect(within(confirm).getByText(/Your comparisons' effect on the order is lost/)).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole("button", { name: "Rebuild" }));
    expect(await screen.findByText("Your ranking is back in tier and critic-score order.")).toBeInTheDocument();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("says why the order couldn't be rebuilt", async () => {
    vi.mocked(rebuildRankingAction).mockResolvedValue({ ok: false, error: "Try again" });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Rebuild order from tiers" }));
    await userEvent.click(within(await screen.findByRole("tooltip")).getByRole("button", { name: "Rebuild" }));
    expect(await screen.findByText("Try again")).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
