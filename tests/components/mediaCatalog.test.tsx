// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";

const router = { push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(app)/media/actions", () => ({ setOwnershipAction: vi.fn(), itemDetailsAction: vi.fn(), triageAction: vi.fn(), setWantAction: vi.fn() }));
vi.mock("@/app/(app)/media/listActions", () => ({ listsForItemAction: vi.fn(), addToMediaListAction: vi.fn(), removeFromMediaListAction: vi.fn(), createMediaListAction: vi.fn() }));

import BrowseClient from "@/app/(app)/media/[type]/BrowseClient";
import MediaPoster from "@/components/MediaPoster";
import MediaOwnershipBadge from "@/components/MediaOwnershipBadge";
import { parseCatalogQuery } from "@/lib/media/catalogQuery";
import { mediaTypeDef } from "@/lib/media/types";
import type { MediaCard } from "@/lib/media/items";
import type { OwnershipView } from "@/lib/media/ownership";
import { itemDetailsAction, setOwnershipAction, setWantAction, triageAction } from "@/app/(app)/media/actions";

const movies = mediaTypeDef("MOVIE");
const card = (over: Partial<MediaCard> = {}): MediaCard => ({
  id: "m1", title: "Heat", year: 1995, posterPath: "/heat.jpg", runtimeMin: 170, genres: ["Crime", "Drama"], tmdbId: 949, imdbId: "tt0113277",
  catalogRank: 120, referenceScore: 88, rtCriticScore: 88, metascore: 76, imdbRating: 8.3, ...over,
});
const bare = card({ id: "m2", title: "Nothing Known", year: null, posterPath: null, runtimeMin: null, genres: [], tmdbId: null, imdbId: null, catalogRank: null, referenceScore: null, rtCriticScore: null, metascore: null, imdbRating: null });
const owned = (over: Partial<OwnershipView> = {}): OwnershipView => ({ ownedOn: ["DISC", "MOVIES_ANYWHERE"], bestFormat: "UHD_BLURAY", source: "MANUAL", updatedBy: "Sam Smith", updatedAt: "2026-11-20T10:00:00Z", ...over });
const q = (params: Record<string, string> = {}) => parseCatalogQuery(params, movies);
const noFacts = { imdbVotes: null, boxOffice: null, originalLanguage: null };
const details = (over: Record<string, unknown> = {}) => ({ ok: true as const, tier: null, rank: null, wanted: false, facts: noFacts, lastChange: null, lists: [], ...over });
type Props = React.ComponentProps<typeof BrowseClient>;
const props = (over: Partial<Props> = {}): Props => ({ type: "MOVIE", slug: "movies", view: "all", query: q(), total: 2, catalogSize: 2, items: [card(), bare], ownership: {}, places: {}, ...over });
const setup = (over: Partial<Props> = {}) =>
  render(
    <App>
      <BrowseClient {...props(over)} />
    </App>
  );
const choose = async (label: string, option: string) => {
  await userEvent.click(screen.getByRole("combobox", { name: label }));
  await userEvent.click((await screen.findAllByTitle(option)).at(-1)!);
};
const openHeat = async () => {
  await userEvent.click(screen.getByRole("button", { name: /^Heat/ }));
  return screen.findByRole("dialog");
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(itemDetailsAction).mockResolvedValue(details({ tier: "LOVE", rank: 3 }));
});

describe("BrowseClient", () => {
  it("says the catalog is empty until a superuser fills it", () => {
    setup({ catalogSize: 0, total: 0, items: [] });
    expect(screen.getByText("The movies catalog is empty. A superuser fills it from Admin → Media.")).toBeInTheDocument();
  });

  it("shows posters with title, year and critic score, my rank and a small owned badge", () => {
    setup({ ownership: { m1: owned() }, places: { m1: { tier: "LOVE", rank: 3 }, m2: { tier: "NOT_FOR_ME", rank: null } } });
    const heat = screen.getByRole("button", { name: /^Heat/ });
    expect(within(heat).getByText("1995 · RT 88%")).toBeInTheDocument();
    expect(heat.querySelector("img")).toHaveAttribute("src", "https://image.tmdb.org/t/p/w185/heat.jpg");
    expect(within(heat).getByLabelText("My #3")).toHaveTextContent("#3");
    expect(within(heat).getByLabelText("Owned: 4K disc · Movies Anywhere")).toHaveTextContent("4K");
    const other = screen.getByRole("button", { name: /^Nothing Known/ });
    expect(within(other).queryByLabelText(/^My #/)).toBeNull();
    expect(within(other).queryByLabelText(/^Owned/)).toBeNull();
    // Looking, not editing: no ownership buttons on the cards.
    expect(screen.queryByRole("button", { name: /owned/ })).toBeNull();
    expect(screen.getByText("2 movies")).toBeInTheDocument();
  });

  it("in Edit media, every card has a compact ownership control and a list button instead of the badge", () => {
    setup({ edit: true, ownership: { m1: owned() } });
    expect(screen.getByRole("button", { name: "Heat: owned, 4K disc · Movies Anywhere" })).toHaveTextContent("4K");
    expect(screen.getByRole("button", { name: "Mark Nothing Known owned" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Heat to a list" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Owned:/)).toBeNull();
  });

  it("counts what's shown: of the whole catalog for everything, and the search it matches", () => {
    const { unmount } = setup({ total: 0, catalogSize: 3000, items: [], query: q({ q: "zzz" }) });
    expect(screen.getByText("0 of 3,000 movies matching “zzz”")).toBeInTheDocument();
    expect(screen.getByText("No movie matches these filters.")).toBeInTheDocument();
    unmount();
    setup({ view: "favorites", total: 1, catalogSize: 3000, items: [card()] });
    expect(screen.getByText("1 movie")).toBeInTheDocument();
  });

  it("says what each empty view is for", () => {
    const { unmount } = setup({ view: "favorites", total: 0, items: [] });
    expect(screen.getByText(/You haven't ranked any movies yet\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sort some" })).toHaveAttribute("href", "/media/movies/rank/sort");
    unmount();
    const c = setup({ view: "collection", total: 0, items: [] });
    expect(screen.getByText(/The household doesn't own any movies yet/)).toBeInTheDocument();
    c.unmount();
    const w = setup({ view: "wishlist", total: 0, items: [] });
    expect(screen.getByText(/Your wish list is empty\. Movies you love or like/)).toBeInTheDocument();
    w.unmount();
    setup({ view: "wishlist", total: 0, items: [], query: q({ decade: "1990" }) });
    expect(screen.getByText("No movie matches these filters.")).toBeInTheDocument();
  });

  it("search looks through every movie from any view; clearing it stays on the view", async () => {
    const { unmount } = setup({ view: "favorites", query: q({ sort: "score", page: "3" }) });
    expect(screen.getByPlaceholderText("Search all movies")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search movies" }), " heat {Enter}");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/all?q=heat&sort=score");
    unmount();
    const fav = setup({ view: "favorites", query: q({ q: "heat" }) });
    await userEvent.clear(screen.getByRole("searchbox", { name: "Search movies" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search movies" }), "{Enter}");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/favorites");
    fav.unmount();
    const all = setup();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search movies" }), "heat{Enter}");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/all?q=heat");
    all.unmount();
    setup({ edit: true });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search movies" }), "heat{Enter}");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?q=heat");
  });

  it("sorts by my rank by default, or another way, through the address", async () => {
    setup({ view: "collection" });
    expect(screen.getByRole("combobox", { name: "Sort by" }).closest(".ant-select")).toHaveTextContent("My rank");
    await choose("Sort by", "Best reviewed first");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/collection?sort=score");
  });

  it("keeps the other filters in a side pane, back to page 1", async () => {
    setup({ view: "wishlist", query: q({ page: "3" }) });
    expect(screen.queryByRole("combobox", { name: "Decade" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
    const pane = await screen.findByRole("dialog");
    expect(within(pane).queryByRole("button", { name: "Clear filters" })).toBeNull();
    for (const [label, option, to] of [
      ["Decade", "1990s", "decade=1990"],
      ["Critic score", "Critics 80+", "score=80"],
      ["My tier", "Not sorted yet", "tier=NEW"],
      ["Owned", "Upgrades (no 4K disc)", "owned=upgrades"],
      ["Where owned", "Prime Video", "where=PRIME_VIDEO"],
      ["Best format", "Blu-ray", "format=BLURAY"],
    ]) {
      await choose(label, option);
      expect(router.push).toHaveBeenLastCalledWith(`/media/movies/wishlist?${to}`);
    }
  });

  it("the pane clears each filter, or all of them, and the button counts them", async () => {
    setup({ query: q({ decade: "1990", score: "70", tier: "LOVE", owned: "yes", where: "disc", format: "DVD", sort: "title" }) });
    expect(screen.getByRole("button", { name: /Filters/ }).closest(".ant-badge")).toHaveTextContent("6");
    await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
    await screen.findByRole("dialog");
    for (const [label, option] of [
      ["Decade", "Any decade"],
      ["Critic score", "Any critic score"],
      ["My tier", "Any tier"],
      ["Owned", "Owned or not"],
      ["Where owned", "Owned anywhere"],
      ["Best format", "Any format"],
    ]) {
      await choose(label, option);
    }
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(router.push.mock.calls.map((c) => c[0])).toEqual([
      "/media/movies/all?score=70&tier=LOVE&owned=yes&where=disc&format=DVD&sort=title",
      "/media/movies/all?decade=1990&tier=LOVE&owned=yes&where=disc&format=DVD&sort=title",
      "/media/movies/all?decade=1990&score=70&owned=yes&where=disc&format=DVD&sort=title",
      "/media/movies/all?decade=1990&score=70&tier=LOVE&where=disc&format=DVD&sort=title",
      "/media/movies/all?decade=1990&score=70&tier=LOVE&owned=yes&format=DVD&sort=title",
      "/media/movies/all?decade=1990&score=70&tier=LOVE&owned=yes&where=disc&sort=title",
      "/media/movies/all?sort=title",
    ]);
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  });

  it("exports the view as shown: its search, filters and sort, every page", () => {
    const { unmount } = setup({ view: "favorites", query: q({ q: "heat", decade: "1990", sort: "title", view: "table", page: "3" }) });
    expect(screen.getByRole("link", { name: /Export/ })).toHaveAttribute("href", "/media/movies/export?view=favorites&q=heat&decade=1990&sort=title");
    unmount();
    setup({ view: "collection" });
    expect(screen.getByRole("link", { name: /Export/ })).toHaveAttribute("href", "/media/movies/export?view=collection");
  });

  it("switches to a table on the same page", async () => {
    setup({ query: q({ page: "2" }), total: 100 });
    await userEvent.click(screen.getByText("Table"));
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/all?view=table&page=2");
  });

  it("the table shows my rank, title, year, critics and where it's owned, and a row opens its details", async () => {
    setup({ query: q({ view: "table" }), ownership: { m1: owned({ ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" }) }, places: { m1: { tier: "LIKE", rank: 7 } } });
    const table = screen.getByRole("table");
    expect(within(table).getByText("#7")).toBeInTheDocument();
    expect(within(table).getByText("RT 88%")).toBeInTheDocument();
    expect(within(table).getByText("Apple TV")).toBeInTheDocument();
    expect(within(table).getAllByText("—").length).toBeGreaterThanOrEqual(3);
    await userEvent.click(within(table).getByText("Heat"));
    expect(await screen.findByText("Heat (1995)")).toBeInTheDocument();
  });

  it("in Edit media the table has the ownership control", () => {
    setup({ edit: true, query: q({ view: "table" }) });
    expect(within(screen.getByRole("table")).getByRole("button", { name: "Mark Heat owned" })).toBeInTheDocument();
  });

  it("pages through a long result", async () => {
    setup({ view: "collection", total: 100, catalogSize: 3000 });
    await userEvent.click(screen.getByTitle("3"));
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/collection?page=3");
  });

  it("marking an item owned shows at once, and opens where it's owned; a fresh page replaces local changes", async () => {
    vi.mocked(setOwnershipAction).mockResolvedValueOnce({ ok: true, ownership: owned({ ownedOn: [], bestFormat: null }) });
    const { rerender } = setup({ edit: true });
    await userEvent.click(screen.getByRole("button", { name: "Mark Heat owned" }));
    expect(setOwnershipAction).toHaveBeenCalledWith("movies", "m1", { owned: true, ownedOn: [] });
    expect(await screen.findByRole("button", { name: "Heat: owned, Owned" })).toBeInTheDocument();
    expect(await screen.findByText("Where does the household own it?")).toBeInTheDocument();
    rerender(
      <App>
        <BrowseClient {...props({ edit: true })} />
      </App>
    );
    expect(screen.getByRole("button", { name: "Mark Heat owned" })).toBeInTheDocument();
  });
});

describe("MediaDetailsDrawer", () => {
  it("shows everything known: runtime, genres, language, critics, popularity, my tier and rank, ownership, lists and links", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValue(
      details({
        tier: "LOVE",
        rank: 3,
        facts: { imdbVotes: 1_234_567, boxOffice: 187_436_818, originalLanguage: "fr" },
        lastChange: { status: "OWNED", source: "IMPORT", updatedAt: "2026-11-20T10:00:00Z", updatedBy: "Sam Smith" },
        lists: [{ id: "l1", name: "Movie night" }],
      })
    );
    setup({ ownership: { m1: owned() } });
    const drawer = await openHeat();
    expect(itemDetailsAction).toHaveBeenCalledWith("movies", "m1");
    expect(within(drawer).getByText("Heat (1995)")).toBeInTheDocument();
    expect(within(drawer).getByText("2h 50m")).toBeInTheDocument();
    expect(within(drawer).getByText("Crime, Drama")).toBeInTheDocument();
    expect(within(drawer).getByText("Rotten Tomatoes 88% · Metascore 76 · IMDb 8.3")).toBeInTheDocument();
    expect(await within(drawer).findByText("French")).toBeInTheDocument();
    expect(within(drawer).getByText(/#120/)).toHaveTextContent("#120 · 1.2M IMDb votes · $187.4M box office");
    expect(within(drawer).getByRole("combobox", { name: "My tier" }).closest(".ant-select")).toHaveTextContent("Love it");
    expect(within(drawer).getByText("#3 in my ranking")).toBeInTheDocument();
    expect(within(drawer).getByText("Off your wish list: the household owns it.")).toBeInTheDocument();
    expect(within(drawer).getByText("Marked owned by Sam Smith in an import on Nov 20, 2026")).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Heat: owned, 4K disc · Movies Anywhere" })).toHaveTextContent("4K disc · Movies Anywhere");
    expect(within(drawer).getByRole("link", { name: "Movie night" })).toHaveAttribute("href", "/lists/l1");
    expect(within(drawer).getByRole("button", { name: "Add Heat to a list" })).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: "Open on TMDB" })).toHaveAttribute("href", "https://www.themoviedb.org/movie/949");
    expect(within(drawer).getByRole("link", { name: "Open on IMDb" })).toHaveAttribute("href", "https://www.imdb.com/title/tt0113277/");
    await userEvent.click(within(drawer).getByRole("button", { name: "Close" }));
  });

  it("an English film with only votes shows no language and just the votes", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValue(details({ facts: { imdbVotes: 900, boxOffice: 0, originalLanguage: "en" } }));
    setup();
    const drawer = await openHeat();
    expect(await within(drawer).findByText(/^· 900 IMDb votes$/)).toBeInTheDocument();
    expect(within(drawer).queryByText("Language")).toBeNull();
  });

  it("a film with only a box office figure shows just that", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValue(details({ facts: { imdbVotes: null, boxOffice: 5_000_000, originalLanguage: null } }));
    setup();
    expect(await within(await openHeat()).findByText(/^· \$5M box office$/)).toBeInTheDocument();
  });

  it("details for an item with nothing known, not sorted, not owned, not wanted", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValue(details({ lastChange: { status: "NOT_OWNED", source: "MANUAL", updatedAt: "2026-11-21T10:00:00Z", updatedBy: null } }));
    setup();
    await userEvent.click(screen.getByRole("button", { name: /^Nothing Known/ }));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByText("No critic scores yet")).toBeInTheDocument();
    expect(await within(drawer).findByText("Marked not owned on Nov 21, 2026")).toBeInTheDocument();
    expect(within(drawer).getByRole("combobox", { name: "My tier" }).closest(".ant-select")).toHaveTextContent("Not sorted yet");
    expect(within(drawer).getByRole("checkbox", { name: "Want it" })).not.toBeChecked();
    expect(within(drawer).queryByText(/wish list/)).toBeNull();
    for (const label of ["Year", "Runtime", "Genres", "Popularity", "Language"]) expect(within(drawer).queryByText(label)).toBeNull();
    expect(within(drawer).queryByRole("link")).toBeNull();
  });

  it("an owned item that isn't wanted says nothing about the wish list", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValue(details({ tier: "OKAY", rank: 9 }));
    setup({ ownership: { m1: owned() } });
    const drawer = await openHeat();
    expect(await within(drawer).findByText("#9 in my ranking")).toBeInTheDocument();
    expect(within(drawer).queryByText(/wish list/)).toBeNull();
  });

  it("says why an item is on the wish list", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValueOnce(details({ tier: "LIKE", rank: 4 }));
    const a = setup();
    expect(await within(await openHeat()).findByText("On your wish list because you like it.")).toBeInTheDocument();
    a.unmount();
    vi.mocked(itemDetailsAction).mockResolvedValueOnce(details({ tier: "LOVE", rank: 1 }));
    const b = setup();
    expect(await within(await openHeat()).findByText("On your wish list because you love it.")).toBeInTheDocument();
    b.unmount();
    vi.mocked(itemDetailsAction).mockResolvedValueOnce(details({ tier: "NOT_SEEN", wanted: true }));
    setup();
    const drawer = await openHeat();
    expect(await within(drawer).findByText("On your wish list.")).toBeInTheDocument();
    expect(within(drawer).getByRole("checkbox", { name: "Want it" })).toBeChecked();
  });

  it("changing my tier places it in my ranking and reloads the details", async () => {
    vi.mocked(triageAction).mockResolvedValueOnce({ ok: true, previous: "LOVE" });
    setup();
    const drawer = await openHeat();
    await within(drawer).findByText("#3 in my ranking");
    await choose("My tier", "Haven't seen it");
    expect(triageAction).toHaveBeenCalledWith("movies", "m1", "NOT_SEEN");
    await waitFor(() => expect(itemDetailsAction).toHaveBeenCalledTimes(2));
  });

  it("marking it wanted saves at once; an error says so and changes nothing", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValue(details());
    vi.mocked(setWantAction).mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, error: "That movie isn't in the catalog" });
    setup();
    const drawer = await openHeat();
    await userEvent.click(await within(drawer).findByRole("checkbox", { name: "Want it" }));
    expect(setWantAction).toHaveBeenCalledWith("movies", "m1", true);
    await waitFor(() => expect(itemDetailsAction).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(drawer).getByRole("checkbox", { name: "Want it" })).toBeEnabled());
    await userEvent.click(within(drawer).getByRole("checkbox", { name: "Want it" }));
    expect(await screen.findByText("That movie isn't in the catalog")).toBeInTheDocument();
    // Ticked at once, then untouched again.
    expect(within(drawer).getByRole("checkbox", { name: "Want it" })).not.toBeChecked();
    expect(itemDetailsAction).toHaveBeenCalledTimes(2);
  });

  it("details that couldn't load show what the card knows", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValueOnce({ ok: false, error: "x" });
    setup();
    await openHeat();
    expect(document.querySelector(".ant-skeleton")).not.toBeNull();
  });

  it("closing the drawer before the details arrive is fine", async () => {
    let release!: () => void;
    vi.mocked(itemDetailsAction).mockImplementationOnce(() => new Promise((r) => (release = () => r(details()))));
    setup();
    await userEvent.click(within(await openHeat()).getByRole("button", { name: "Close" }));
    release();
    await waitFor(() => expect(itemDetailsAction).toHaveBeenCalledTimes(1));
  });

  it("an ownership change in the drawer updates the card too and reloads the details; a fresh page leaves the drawer alone", async () => {
    vi.mocked(setOwnershipAction).mockResolvedValueOnce({ ok: true, ownership: null });
    const { rerender } = setup({ ownership: { m1: owned() } });
    const drawer = await openHeat();
    await userEvent.click(within(drawer).getByRole("button", { name: "Heat: owned, 4K disc · Movies Anywhere" }));
    await userEvent.click((await screen.findAllByRole("button", { name: "Not owned" })).at(-1)!);
    await waitFor(() => expect(setOwnershipAction).toHaveBeenCalledWith("movies", "m1", { owned: false }));
    await waitFor(() => expect(within(drawer).getByRole("button", { name: "Mark Heat owned" })).toBeInTheDocument());
    await waitFor(() => expect(itemDetailsAction).toHaveBeenCalledTimes(2));
    expect(screen.queryByLabelText(/^Owned:/)).toBeNull();
    // The page refreshes (the item left the view, say): the open details keep what they show.
    vi.mocked(setOwnershipAction).mockResolvedValueOnce({ ok: true, ownership: owned({ ownedOn: [], bestFormat: null }) });
    await userEvent.click(within(drawer).getByRole("button", { name: "Mark Heat owned" }));
    expect(await within(drawer).findByRole("button", { name: "Heat: owned, Owned" })).toBeInTheDocument();
    rerender(
      <App>
        <BrowseClient {...props({ items: [bare], total: 1 })} />
      </App>
    );
    expect(within(drawer).getByRole("button", { name: "Heat: owned, Owned" })).toBeInTheDocument();
  });
});

describe("MediaPoster and MediaOwnershipBadge", () => {
  it("a poster is a plain tile with the title when there's no image", () => {
    const { container } = render(<MediaPoster path={null} title="Heat" width={100} />);
    expect(container.querySelector(".media-poster-empty")).toHaveTextContent("Heat");
    expect(container.querySelector(".media-poster-empty")).toHaveStyle({ width: "100px", height: "150px" });
  });
  it("the badge says where it's owned, and nothing when it isn't", () => {
    const { container, rerender } = render(<MediaOwnershipBadge ownership={{ ownedOn: ["DISC"], bestFormat: "DVD" }} />);
    expect(container).toHaveTextContent("DVD disc");
    rerender(<MediaOwnershipBadge ownership={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
