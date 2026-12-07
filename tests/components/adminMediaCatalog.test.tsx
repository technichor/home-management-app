// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/admin/media/actions", () => ({
  addItemAction: vi.fn(),
  boxOfficeBatchAction: vi.fn(),
  cancelSeedAction: vi.fn(),
  findItemsAction: vi.fn(),
  imdbBatchAction: vi.fn(),
  ratingsBatchAction: vi.fn(),
  readImdbAction: vi.fn(),
  setImdbTargetSizeAction: vi.fn(),
  resetRatingsAction: vi.fn(),
  seedBatchAction: vi.fn(),
  setRetiredAction: vi.fn(),
  setTargetSizeAction: vi.fn(),
}));

import AdminMediaCatalog from "@/components/AdminMediaCatalog";
import * as actions from "@/app/admin/media/actions";
import type { CatalogStatus } from "@/lib/media/catalog";

const status = (over: Partial<CatalogStatus> = {}): CatalogStatus => ({
  configured: { source: true, ratings: true },
  sourceName: "TMDB",
  targetSize: 3000,
  active: 1200,
  retired: 3,
  seed: null,
  lastSeedFinishedAt: null,
  ratings: { fetched: 900, pending: 300, noImdbId: 4 },
  imdb: { targetSize: 3000, readAt: null, listed: 0, queued: 0 },
  boxOffice: { fetched: 0, pending: 0 },
  ...over,
});
const setup = (over: Partial<CatalogStatus> = {}) =>
  render(
    <App>
      <AdminMediaCatalog slug="movies" label="Movies" singular="movie" plural="movies" status={status(over)} />
    </App>
  );
const seedResult = (over: object = {}) => ({ ok: true as const, added: 100, refreshed: 0, done: false, removed: 0, retired: 0, nextPage: 6, lastPage: 150, ...over });

beforeEach(() => vi.clearAllMocks());

describe("AdminMediaCatalog", () => {
  it("shows the catalog's size and critic-score progress", () => {
    setup();
    expect(screen.getByText("1,200")).toBeInTheDocument();
    expect(screen.getByText(/movies in the catalog/)).toBeInTheDocument();
    expect(screen.getByText(/300 to go, 4 without an IMDb id/)).toBeInTheDocument();
    expect(screen.getByText(/Last finished: never\./)).toBeInTheDocument();
  });

  it("says when the sources aren't set up, and disables what needs them", () => {
    setup({ configured: { source: false, ratings: false }, ratings: { fetched: 0, pending: 0, noImdbId: 0 }, lastSeedFinishedAt: new Date("2026-11-20T15:00:00Z") });
    expect(screen.getByText(/add TMDB_READ_TOKEN/)).toBeInTheDocument();
    expect(screen.getByText(/add OMDB_API_KEY/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Seed / refresh the catalog" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Fetch critic scores" })).toBeDisabled();
    expect(screen.queryByText(/without an IMDb id/)).toBeNull();
    expect(screen.getByText(/Last finished: Nov 20, 2026/)).toBeInTheDocument();
  });

  it("runs seed batches one after another until the seed is done", async () => {
    vi.mocked(actions.seedBatchAction).mockResolvedValueOnce(seedResult()).mockResolvedValueOnce(seedResult({ done: true, added: 4, refreshed: 96, removed: 2, retired: 1, nextPage: null }));
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Seed / refresh the catalog" }));
    expect(await screen.findByText(/Seed finished: 4 added, 96 refreshed in the last batch; 2 removed and 1 retired/)).toBeInTheDocument();
    expect(actions.seedBatchAction).toHaveBeenCalledTimes(2);
    expect(actions.seedBatchAction).toHaveBeenCalledWith("movies");
    expect(router.refresh).toHaveBeenCalled();
  });

  it("stops after the current batch when asked, and shows how far it got", async () => {
    let release!: () => void;
    vi.mocked(actions.seedBatchAction).mockImplementation(() => new Promise((r) => (release = () => r(seedResult()))));
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Seed / refresh the catalog" }));
    await userEvent.click(await screen.findByRole("button", { name: "Stop after this batch" }));
    release();
    expect(await screen.findByText("Seeding: page 5 of 150 done (100 added, 0 refreshed in this batch).")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop after this batch" })).toBeNull());
    expect(actions.seedBatchAction).toHaveBeenCalledTimes(1);
  });

  it("stops and says why when a batch fails", async () => {
    vi.mocked(actions.seedBatchAction).mockResolvedValue({ ok: false, error: "TMDB couldn't be reached" });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Seed / refresh the catalog" }));
    expect(await screen.findByText("TMDB couldn't be reached")).toBeInTheDocument();
    expect(actions.seedBatchAction).toHaveBeenCalledTimes(1);
  });

  it("a seed part way through can be continued or cancelled", async () => {
    vi.mocked(actions.cancelSeedAction).mockResolvedValue({ ok: true });
    setup({ seed: { nextPage: 31, lastPage: 150 } });
    expect(screen.getByText(/next is page 31 of 150/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue the seed" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel the seed" }));
    expect(await screen.findByText("Seed stopped")).toBeInTheDocument();
    expect(actions.cancelSeedAction).toHaveBeenCalledWith("movies");
  });

  it("fetches critic scores until none are left, or until the daily limit", async () => {
    vi.mocked(actions.ratingsBatchAction).mockResolvedValueOnce({ ok: true, fetched: 40, limitReached: false, remaining: 40 }).mockResolvedValueOnce({ ok: true, fetched: 40, limitReached: false, remaining: 0 });
    const { unmount } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Fetch critic scores" }));
    expect(await screen.findByText("Every critic score has been fetched.")).toBeInTheDocument();
    unmount();
    vi.mocked(actions.ratingsBatchAction).mockResolvedValueOnce({ ok: true, fetched: 10, limitReached: false, remaining: 1290 }).mockResolvedValueOnce({ ok: true, fetched: 3, limitReached: true, remaining: 1287 });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Fetch critic scores" }));
    expect(await screen.findByText("OMDb's daily limit is reached; 1,287 left. Run it again tomorrow.")).toBeInTheDocument();
  });

  it("shows the critic-score progress between batches", async () => {
    let release!: () => void;
    vi.mocked(actions.ratingsBatchAction)
      .mockResolvedValueOnce({ ok: true, fetched: 40, limitReached: false, remaining: 260 })
      .mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true, fetched: 40, limitReached: false, remaining: 0 }))));
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Fetch critic scores" }));
    expect(await screen.findByText("Fetching critic scores: 260 left.")).toBeInTheDocument();
    release();
    expect(await screen.findByText("Every critic score has been fetched.")).toBeInTheDocument();
  });

  it("saves a new catalog size, and has every score fetched again", async () => {
    vi.mocked(actions.setTargetSizeAction).mockResolvedValue({ ok: true });
    vi.mocked(actions.resetRatingsAction).mockResolvedValue({ ok: false, error: "Nope" });
    setup();
    const save = screen.getByRole("button", { name: "Save size" });
    expect(save).toBeDisabled();
    const size = screen.getByRole("spinbutton", { name: "Catalog size" });
    await userEvent.clear(size);
    await userEvent.type(size, "3500");
    await userEvent.click(save);
    await waitFor(() => expect(actions.setTargetSizeAction).toHaveBeenCalledWith("movies", 3500));
    expect(await screen.findByText("Catalog size saved")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Fetch all again" }));
    expect(await screen.findByText("Nope")).toBeInTheDocument();
  });

  it("adds a movie by TMDB id", async () => {
    vi.mocked(actions.addItemAction).mockResolvedValueOnce({ ok: true, title: "Heat", year: 1995, existed: false }).mockResolvedValueOnce({ ok: true, title: "Odd", year: null, existed: true }).mockResolvedValueOnce({ ok: false, error: "TMDB has no movie with id 5" });
    setup();
    const id = screen.getByRole("spinbutton", { name: "TMDB id" });
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    await userEvent.type(id, "949");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Added Heat (1995)")).toBeInTheDocument();
    expect(actions.addItemAction).toHaveBeenCalledWith("movies", 949);
    await userEvent.type(id, "7");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Updated Odd")).toBeInTheDocument();
    await userEvent.type(id, "5");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("TMDB has no movie with id 5")).toBeInTheDocument();
  });

  it("finds movies, and retires or restores one", async () => {
    const heat = { id: "m1", title: "Heat", year: 1995, tmdbId: 949, catalogRank: 120, retiredAt: null, addedManually: false };
    const old = { id: "m2", title: "Heat Wave", year: null, tmdbId: 5, catalogRank: null, retiredAt: new Date(), addedManually: true };
    vi.mocked(actions.findItemsAction).mockResolvedValue({ ok: true, items: [heat, old] });
    vi.mocked(actions.setRetiredAction).mockResolvedValue({ ok: true });
    setup();
    await userEvent.type(screen.getByRole("searchbox", { name: "Find a movie" }), "heat{Enter}");
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Heat (1995)")).toBeInTheDocument();
    expect(within(table).getByText("Heat Wave")).toBeInTheDocument();
    expect(within(table).getByText("Added by hand")).toBeInTheDocument();
    expect(within(table).getByText("—")).toBeInTheDocument();
    await userEvent.click(within(table).getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(actions.setRetiredAction).toHaveBeenCalledWith("movies", "m1", true));
    await userEvent.click(within(table).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(actions.setRetiredAction).toHaveBeenCalledWith("movies", "m2", false));
    expect(actions.findItemsAction).toHaveBeenCalledTimes(3);
  });

  it("says when nothing matches, and why a search or retire failed", async () => {
    vi.mocked(actions.findItemsAction).mockResolvedValueOnce({ ok: true, items: [] }).mockResolvedValueOnce({ ok: false, error: "Search failed" });
    setup();
    const search = screen.getByRole("searchbox", { name: "Find a movie" });
    await userEvent.type(search, "zzz{Enter}");
    expect(await screen.findByText('No movie matches "zzz"')).toBeInTheDocument();
    await userEvent.type(search, "{Enter}");
    expect(await screen.findByText("Search failed")).toBeInTheDocument();
  });

  it("reports a failed retire", async () => {
    vi.mocked(actions.findItemsAction).mockResolvedValue({ ok: true, items: [{ id: "m1", title: "Heat", year: 1995, tmdbId: 949, catalogRank: 1, retiredAt: null, addedManually: false }] });
    vi.mocked(actions.setRetiredAction).mockResolvedValue({ ok: false, error: "That movie isn't in the catalog" });
    setup();
    await userEvent.type(screen.getByRole("searchbox", { name: "Find a movie" }), "heat{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Retire" }));
    expect(await screen.findByText("That movie isn't in the catalog")).toBeInTheDocument();
  });

  it("reads IMDb and says what it found; a failure is a message", async () => {
    vi.mocked(actions.readImdbAction).mockResolvedValueOnce({ ok: true, titles: 20000, inCatalog: 1800, queued: 1200, reranked: 2500 });
    setup();
    expect(screen.getByText(/Last read: never\. 0 of the catalog are in IMDb's list\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /waiting/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Read IMDb and rank" }));
    expect(await screen.findByText("Read IMDb: 1,800 of its top movies are in the catalog and 1,200 are waiting to be added; 2,500 ranks changed.")).toBeInTheDocument();
    expect(actions.readImdbAction).toHaveBeenCalledWith("movies");
    expect(router.refresh).toHaveBeenCalled();
    vi.mocked(actions.readImdbAction).mockResolvedValueOnce({ ok: false, error: "IMDb's title.basics.tsv.gz couldn't be downloaded" });
    // The spinner's fading out keeps "loading" in the button's name for a while; its text is back at once.
    await waitFor(() => expect(screen.getByText("Read IMDb and rank").closest("button")).not.toBeDisabled());
    await userEvent.click(screen.getByText("Read IMDb and rank"));
    expect(await screen.findByText("IMDb's title.basics.tsv.gz couldn't be downloaded")).toBeInTheDocument();
  });

  it("adds the movies waiting from IMDb's list, batch after batch, then says it's done", async () => {
    vi.mocked(actions.imdbBatchAction)
      .mockResolvedValueOnce({ ok: true, added: 48, matched: 1, notFound: 1, remaining: 1150 })
      .mockResolvedValueOnce({ ok: true, added: 40, matched: 0, notFound: 2, remaining: 0 });
    setup({ imdb: { targetSize: 3000, readAt: new Date("2026-12-03T15:00:00Z"), listed: 1800, queued: 1200 } });
    expect(screen.getByText(/Last read: Dec 3, 2026.*1,800 of the catalog are in IMDb's list; 1,200 are waiting to be added\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add the 1,200 waiting" }));
    expect(await screen.findByText(/Every movie from IMDb's list has been added, and the catalog ranked again \(40 added, 0 already here and 2 not on TMDB/)).toBeInTheDocument();
    expect(actions.imdbBatchAction).toHaveBeenCalledTimes(2);
  });

  it("shows the progress of adding from IMDb between batches", async () => {
    let release!: () => void;
    vi.mocked(actions.imdbBatchAction)
      .mockResolvedValueOnce({ ok: true, added: 48, matched: 1, notFound: 1, remaining: 1150 })
      .mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true, added: 0, matched: 0, notFound: 0, remaining: 0 }))));
    setup({ imdb: { targetSize: 3000, readAt: null, listed: 0, queued: 1200 } });
    await userEvent.click(screen.getByRole("button", { name: "Add the 1,200 waiting" }));
    expect(await screen.findByText("Adding from IMDb's list: 1,150 left (48 added, 1 already here and 1 not on TMDB in this batch).")).toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.getByText(/has been added/)).toBeInTheDocument());
  });

  it("saves the size of IMDb's list", async () => {
    vi.mocked(actions.setImdbTargetSizeAction).mockResolvedValue({ ok: true });
    setup();
    const save = screen.getByRole("button", { name: "Save list size" });
    expect(save).toBeDisabled();
    const size = screen.getByRole("spinbutton", { name: "IMDb list size" });
    await userEvent.clear(size);
    await userEvent.type(size, "4000");
    await userEvent.click(save);
    expect(await screen.findByText("IMDb list size saved")).toBeInTheDocument();
    expect(actions.setImdbTargetSizeAction).toHaveBeenCalledWith("movies", 4000);
  });

  it("fetches box office, batch after batch, until none are waiting; without any waiting there's no button", async () => {
    let release!: () => void;
    vi.mocked(actions.boxOfficeBatchAction)
      .mockResolvedValueOnce({ ok: true, fetched: 100, remaining: 9900 })
      .mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true, fetched: 100, remaining: 0 }))));
    const { unmount } = setup({ boxOffice: { fetched: 0, pending: 10000 } });
    expect(screen.getByText(/Box office and original language from TMDB: 0 fetched, 10,000 waiting/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Fetch box office" }));
    expect(await screen.findByText("Fetching box office: 9,900 left.")).toBeInTheDocument();
    release();
    expect(await screen.findByText("Every box office figure has been fetched, and the catalog ranked again.")).toBeInTheDocument();
    expect(actions.boxOfficeBatchAction).toHaveBeenCalledWith("movies");
    unmount();
    setup({ boxOffice: { fetched: 10000, pending: 0 } });
    expect(screen.getByText(/from TMDB: 10,000 fetched\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fetch box office" })).toBeNull();
  });

  it("stops fetching box office when a batch finds nothing to fetch", async () => {
    vi.mocked(actions.boxOfficeBatchAction).mockResolvedValueOnce({ ok: true, fetched: 0, remaining: 3 });
    setup({ boxOffice: { fetched: 0, pending: 3 } });
    await userEvent.click(screen.getByRole("button", { name: "Fetch box office" }));
    expect(await screen.findByText("Fetching box office: 3 left.")).toBeInTheDocument();
    expect(actions.boxOfficeBatchAction).toHaveBeenCalledTimes(1);
  });
});
