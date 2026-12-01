// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";

const router = { push: vi.fn(), refresh: vi.fn() };
let pathname = "/media/movies/rank";
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => pathname }));
vi.mock("@/app/(app)/media/actions", () => ({ triageAction: vi.fn(), triageQueueAction: vi.fn(), compareAction: vi.fn() }));

import TriageClient from "@/app/(app)/media/[type]/rank/sort/TriageClient";
import MediaCompareClient, { FOCUS_MODES, FOCUS_SIZE, type CompareCard } from "@/app/(app)/media/[type]/rank/compare/MediaCompareClient";
import MediaRankTabs from "@/components/MediaRankTabs";
import { compareAction, triageAction, triageQueueAction } from "@/app/(app)/media/actions";
import type { TriageCard } from "@/lib/media/rankingViews";

const movie = (n: number, over: Partial<TriageCard> = {}): TriageCard => ({
  id: `m${n}`, title: `Movie ${n}`, year: 2000 + n, posterPath: null, runtimeMin: null, genres: [], tmdbId: n, imdbId: null,
  catalogRank: n, referenceScore: null, rtCriticScore: n === 1 ? 88 : null, metascore: null, imdbRating: null, tier: null,
  owned: n === 1 ? { ownedOn: ["DISC", "APPLE_TV"], bestFormat: "BLURAY" } : null, ...over,
});
/** The movie triage is showing (its title line; the placeholder poster repeats the title). */
const showing = () => document.querySelector(".media-triage-title")?.firstChild?.textContent;
const showsMovie = (n: number) => waitFor(() => expect(showing()).toBe(`Movie ${n}`));
const counts = { LOVE: 1, LIKE: 0, OKAY: 0, NOT_FOR_ME: 2, NOT_SEEN: 3, SKIP: 0, UNSORTED: 30 };
type TriageProps = React.ComponentProps<typeof TriageClient>;
const triage = (over: Partial<TriageProps> = {}) =>
  render(
    <App>
      <TriageClient type="MOVIE" slug="movies" filter="NEW" counts={counts} initialQueue={Array.from({ length: 12 }, (_, i) => movie(i + 1))} {...over} />
    </App>
  );

beforeEach(() => {
  vi.clearAllMocks();
  pathname = "/media/movies/rank";
  vi.mocked(triageAction).mockResolvedValue({ ok: true, previous: null });
  vi.mocked(triageQueueAction).mockResolvedValue({ ok: true, items: [] });
});

describe("MediaRankTabs", () => {
  it("links My ranking (the board) and Sort new, marks the current one, and exports; Fine-tune isn't a tab", () => {
    pathname = "/media/movies/rank/sort";
    render(<MediaRankTabs slug="movies" />);
    expect(screen.getByRole("link", { name: "My ranking" })).toHaveAttribute("href", "/media/movies/rank");
    expect(screen.getByRole("link", { name: "Sort new" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("link", { name: /Compare|Fine-tune/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Export my ranking/ })).toHaveAttribute("href", "/media/movies/rank/export");
  });
});

describe("TriageClient", () => {
  it("shows one movie at a time with its critic score, and the counts per tier", () => {
    triage();
    expect(showing()).toBe("Movie 1");
    expect(screen.getByText("RT 88%")).toBeInTheDocument();
    expect(screen.getByText("Blu-ray disc · Apple TV")).toBeInTheDocument();
    expect(screen.getByText("Not sorted (30)")).toBeInTheDocument();
    expect(screen.getByText("Love it (1)")).toBeInTheDocument();
    expect(screen.getByText("Not for me (2)")).toBeInTheDocument();
    expect(screen.getByText("Haven't seen (3)")).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Love it 1", "Like it 2", "It's fine 3", "Not for me 4", "Haven't seen it 0"]);
  });

  it("saves each answer at once, moves on, updates the counts, and can undo the last one", async () => {
    triage();
    await userEvent.click(screen.getByRole("button", { name: /^Love it/ }));
    expect(triageAction).toHaveBeenCalledWith("movies", "m1", "LOVE");
    await showsMovie(2);
    expect(screen.getByText("Love it (2)")).toBeInTheDocument();
    expect(screen.getByText("Not sorted (29)")).toBeInTheDocument();
    expect(screen.getByText(/Movie 1: Love it\./)).toBeInTheDocument();
    expect(screen.getByText("No critic score yet")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(triageAction).toHaveBeenLastCalledWith("movies", "m1", "UNSORTED");
    await showsMovie(1);
    expect(screen.getByText("Love it (1)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("answers with the keys 1, 2, 3, 4 and 0, but not while typing", async () => {
    triage();
    fireEvent.keyDown(window, { key: "2" });
    await waitFor(() => expect(triageAction).toHaveBeenCalledWith("movies", "m1", "LIKE"));
    await showsMovie(2);
    fireEvent.keyDown(window, { key: "0" });
    await waitFor(() => expect(triageAction).toHaveBeenCalledWith("movies", "m2", "NOT_SEEN"));
    await showsMovie(3);
    fireEvent.keyDown(window, { key: "4" });
    await waitFor(() => expect(triageAction).toHaveBeenCalledWith("movies", "m3", "NOT_FOR_ME"));
    await showsMovie(4);
    expect(screen.getByText("Haven't seen (4)")).toBeInTheDocument();
    expect(screen.getByText("Not for me (3)")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "x" });
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "1" });
    expect(triageAction).toHaveBeenCalledTimes(3);
  });

  it("ignores answers while one is being saved, and keys once everything is sorted", async () => {
    let release!: () => void;
    vi.mocked(triageAction).mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true, previous: null }))));
    triage({ initialQueue: [movie(1)] });
    fireEvent.keyDown(window, { key: "1" });
    await waitFor(() => expect(screen.getByRole("button", { name: /^Like it/ })).toBeDisabled());
    fireEvent.keyDown(window, { key: "2" });
    release();
    expect(await screen.findByText("You've sorted every movie in the catalog.")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "3" });
    expect(triageAction).toHaveBeenCalledTimes(1);
  });

  it("fetches more as the queue runs low, leaving out what's on screen and what was answered", async () => {
    vi.mocked(triageQueueAction).mockResolvedValue({ ok: true, items: [movie(12), movie(40)] });
    triage();
    for (let i = 1; i <= 3; i++) {
      await userEvent.click(screen.getByRole("button", { name: /^It's fine/ }));
      await showsMovie(i + 1);
    }
    // 12 to start: the third answer leaves 9, below the refill mark of 10.
    expect(triageQueueAction).toHaveBeenCalledTimes(1);
    const [, filter, exclude] = vi.mocked(triageQueueAction).mock.calls[0];
    expect(filter).toBe("NEW");
    expect(exclude).toEqual(expect.arrayContaining(["m1", "m3", "m12"]));
  });

  it("stops asking for more once there is none, and says when everything is sorted", async () => {
    triage({ initialQueue: [movie(1)] });
    await userEvent.click(screen.getByRole("button", { name: /^Love it/ }));
    expect(await screen.findByText("You've sorted every movie in the catalog.")).toBeInTheDocument();
    expect(triageQueueAction).toHaveBeenCalledTimes(1);
  });

  it("a failed refill is quietly retried next time", async () => {
    vi.mocked(triageQueueAction).mockResolvedValue({ ok: false, error: "x" });
    triage({ initialQueue: [movie(1), movie(2)] });
    await userEvent.click(screen.getByRole("button", { name: /^Love it/ }));
    await showsMovie(2);
    await userEvent.click(screen.getByRole("button", { name: /^Love it/ }));
    await waitFor(() => expect(triageQueueAction).toHaveBeenCalledTimes(2));
  });

  it("says why an answer or an undo wasn't saved, and stays put", async () => {
    triage();
    vi.mocked(triageAction).mockResolvedValueOnce({ ok: false, error: "That movie isn't in the catalog" });
    await userEvent.click(screen.getByRole("button", { name: /^Love it/ }));
    expect(await screen.findByText("That movie isn't in the catalog")).toBeInTheDocument();
    expect(showing()).toBe("Movie 1");
    await userEvent.click(screen.getByRole("button", { name: /^Love it/ }));
    await showsMovie(2);
    vi.mocked(triageAction).mockResolvedValueOnce({ ok: false, error: "Undo failed" });
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Undo failed")).toBeInTheDocument();
    expect(showing()).toBe("Movie 2");
  });

  it("revisits a tier: shows the current tier, undo puts it back there, and switching filters changes the address", async () => {
    vi.mocked(triageAction).mockResolvedValue({ ok: true, previous: "LOVE" });
    triage({ filter: "LOVE", initialQueue: [movie(1, { tier: "LOVE" }), movie(2, { tier: "LOVE" })] });
    expect(screen.getByText("Now: Love it")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Like it/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(triageAction).toHaveBeenLastCalledWith("movies", "m1", "LOVE");
    await userEvent.click(screen.getByText(/^Haven't seen \(/));
    expect(router.push).toHaveBeenCalledWith("/media/movies/rank/sort?filter=NOT_SEEN");
    await userEvent.click(screen.getByText(/^Not for me \(/));
    expect(router.push).toHaveBeenCalledWith("/media/movies/rank/sort?filter=NOT_FOR_ME");
    await userEvent.click(screen.getByText(/^Not sorted/));
    expect(router.push).toHaveBeenCalledWith("/media/movies/rank/sort");
  });

  it("says when a tier is empty", () => {
    triage({ filter: "OKAY", initialQueue: [] });
    expect(screen.getByText("No movies in It's fine.")).toBeInTheDocument();
  });
});

const card = (n: number, over: Partial<CompareCard> = {}): CompareCard => ({
  id: `m${n}`, text: `Movie ${n}`, detail: null, rating: 1500, comparisonCount: 0, rank: n, year: 2000, posterPath: null, rtCriticScore: null, metascore: null, imdbRating: null, owned: null, ...over,
});

describe("MediaCompareClient", () => {
  const compare = (items = [card(1, { rtCriticScore: 90, owned: { ownedOn: ["MOVIES_ANYWHERE"], bestFormat: "DIGITAL" } }), card(2)]) =>
    render(
      <App>
        <MediaCompareClient type="MOVIE" slug="movies" items={items} />
      </App>
    );

  it("asks the category's question with poster cards, and saves an answer for the person", async () => {
    vi.mocked(compareAction).mockResolvedValue({ ok: true, a: 1516, b: 1484 });
    compare();
    expect(screen.getByRole("heading", { name: "Which do you like more?" })).toBeInTheDocument();
    expect(screen.getByText("2000 · RT 90%")).toBeInTheDocument();
    expect(screen.getByText("Movies Anywhere")).toBeInTheDocument();
    expect(screen.getByText(/Keys: ← left/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowDown" });
    await waitFor(() => expect(compareAction).toHaveBeenCalledWith("movies", expect.any(String), expect.any(String), "EQUAL"));
    expect(await screen.findByText(/1 comparison made. The ranking is already re-sorted/)).toBeInTheDocument();
  });

  it("'Haven't seen this one' marks the movie Haven't seen, without recording a comparison", async () => {
    vi.mocked(triageAction).mockResolvedValue({ ok: true, previous: "LIKE" });
    compare([card(1), card(2), card(3)]);
    await userEvent.click(screen.getAllByRole("button", { name: "Haven't seen this one" })[0]);
    await waitFor(() => expect(triageAction).toHaveBeenCalledWith("movies", expect.stringMatching(/^m\d$/), "NOT_SEEN"));
    expect(compareAction).not.toHaveBeenCalled();
  });

  it("needs two ranked movies", () => {
    compare([card(1)]);
    expect(screen.getByText(/Comparing needs at least two movies you love, like or find fine/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to my ranking" })).toHaveAttribute("href", "/media/movies/rank");
  });

  it("focus modes: Top 150 by rank first (the default), then the least compared, then all", () => {
    const items = Array.from({ length: FOCUS_SIZE + 10 }, (_, i) => card(i, { rank: i + 1, rating: 1000 + i, comparisonCount: i % 2 ? 9 : 0 })).reverse();
    const [top, least, all] = FOCUS_MODES;
    expect(top.label).toBe("Top 150");
    expect(all.select(items)).toHaveLength(FOCUS_SIZE + 10);
    const topPicked = top.select(items);
    expect(topPicked).toHaveLength(FOCUS_SIZE);
    expect(topPicked[0].id).toBe("m0");
    expect(topPicked.some((i) => i.id === `m${FOCUS_SIZE + 5}`)).toBe(false);
    expect(least.select(items).slice(0, 80).every((i) => i.comparisonCount === 0)).toBe(true);
    expect(least.select(items)).toHaveLength(FOCUS_SIZE);
  });
});
