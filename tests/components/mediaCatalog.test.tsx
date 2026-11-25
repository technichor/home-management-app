// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";

const router = { push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(app)/media/actions", () => ({ setOwnershipAction: vi.fn(), itemDetailsAction: vi.fn() }));
vi.mock("@/app/(app)/media/listActions", () => ({ listsForItemAction: vi.fn(), addToMediaListAction: vi.fn(), removeFromMediaListAction: vi.fn(), createMediaListAction: vi.fn() }));

import CatalogClient from "@/app/(app)/media/[type]/catalog/CatalogClient";
import MediaPoster from "@/components/MediaPoster";
import MediaOwnershipBadge from "@/components/MediaOwnershipBadge";
import { parseCatalogQuery } from "@/lib/media/catalogQuery";
import { mediaTypeDef } from "@/lib/media/types";
import type { MediaCard } from "@/lib/media/items";
import type { OwnershipView } from "@/lib/media/ownership";
import { itemDetailsAction, setOwnershipAction } from "@/app/(app)/media/actions";

const movies = mediaTypeDef("MOVIE");
const card = (over: Partial<MediaCard> = {}): MediaCard => ({
  id: "m1", title: "Heat", year: 1995, posterPath: "/heat.jpg", runtimeMin: 170, genres: ["Crime", "Drama"], tmdbId: 949, imdbId: "tt0113277",
  catalogRank: 120, referenceScore: 88, rtCriticScore: 88, metascore: 76, imdbRating: 8.3, ...over,
});
const bare = card({ id: "m2", title: "Nothing Known", year: null, posterPath: null, runtimeMin: null, genres: [], tmdbId: null, imdbId: null, catalogRank: null, referenceScore: null, rtCriticScore: null, metascore: null, imdbRating: null });
const owned = (over: Partial<OwnershipView> = {}): OwnershipView => ({ ownedOn: ["DISC", "MOVIES_ANYWHERE"], bestFormat: "UHD_BLURAY", source: "MANUAL", updatedBy: "Sam Smith", updatedAt: "2026-11-20T10:00:00Z", ...over });
const q = (params: Record<string, string> = {}) => parseCatalogQuery(params, movies);
type Props = React.ComponentProps<typeof CatalogClient>;
const setup = (over: Partial<Props> = {}) =>
  render(
    <App>
      <CatalogClient type="MOVIE" slug="movies" query={q()} total={2} catalogSize={2} items={[card(), bare]} ownership={{}} {...over} />
    </App>
  );
const choose = async (label: string, option: string) => {
  await userEvent.click(screen.getByRole("combobox", { name: label }));
  await userEvent.click((await screen.findAllByTitle(option)).at(-1)!);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(itemDetailsAction).mockResolvedValue({ ok: true, tier: "LOVE", rank: 3, lastChange: null, lists: [] });
});

describe("CatalogClient", () => {
  it("says the catalog is empty until a superuser fills it", () => {
    setup({ catalogSize: 0, total: 0, items: [] });
    expect(screen.getByText("The movies catalog is empty. A superuser fills it from Admin → Media.")).toBeInTheDocument();
  });

  it("shows posters with title, year and critic score, and the household's ownership on each", () => {
    setup({ ownership: { m1: owned() } });
    const heat = screen.getByRole("button", { name: /^Heat(?!:)/ });
    expect(within(heat).getByText("1995 · RT 88%")).toBeInTheDocument();
    expect(heat.querySelector("img")).toHaveAttribute("src", "https://image.tmdb.org/t/p/w185/heat.jpg");
    expect(screen.getByRole("button", { name: "Heat: owned, 4K disc · Movies Anywhere" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark Nothing Known owned" })).toBeInTheDocument();
    expect(screen.getByText("2 movies")).toBeInTheDocument();
  });

  it("says how many of the catalog match, and when none do", () => {
    setup({ total: 0, catalogSize: 3000, items: [] });
    expect(screen.getByText("0 of 3,000 movies")).toBeInTheDocument();
    expect(screen.getByText("No movie matches these filters.")).toBeInTheDocument();
  });

  it("searches and filters through the address, back to page 1", async () => {
    setup({ query: q({ page: "3" }) });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search movies" }), " heat {Enter}");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?q=heat");
    await choose("Decade", "1990s");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?decade=1990");
    await choose("Critic score", "Critics 80+");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?score=80");
    await choose("My tier", "Not sorted yet");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?tier=NEW");
    await choose("Owned", "Upgrades (no 4K disc)");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?owned=upgrades");
    await choose("Where owned", "Prime Video");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?where=PRIME_VIDEO");
    await choose("Best format", "Blu-ray");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?format=BLURAY");
    await choose("Sort by", "Best reviewed first");
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?sort=score");
  });

  it("clears each filter", async () => {
    setup({ query: q({ decade: "1990", score: "70", tier: "LOVE", owned: "yes", where: "disc", format: "DVD" }) });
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
    const calls = router.push.mock.calls.map((c) => c[0]);
    expect(calls).toEqual([
      "/media/movies/catalog?score=70&tier=LOVE&owned=yes&where=disc&format=DVD",
      "/media/movies/catalog?decade=1990&tier=LOVE&owned=yes&where=disc&format=DVD",
      "/media/movies/catalog?decade=1990&score=70&owned=yes&where=disc&format=DVD",
      "/media/movies/catalog?decade=1990&score=70&tier=LOVE&where=disc&format=DVD",
      "/media/movies/catalog?decade=1990&score=70&tier=LOVE&owned=yes&format=DVD",
      "/media/movies/catalog?decade=1990&score=70&tier=LOVE&owned=yes&where=disc",
    ]);
  });

  it("sorting by my rank says it shows only the person's ranking", () => {
    setup({ query: q({ sort: "mine" }), total: 1, catalogSize: 3000 });
    expect(screen.getByText(/Only movies in your ranking, in its order\./)).toBeInTheDocument();
  });

  it("switches to a table on the same page", async () => {
    setup({ query: q({ page: "2" }), total: 100 });
    await userEvent.click(screen.getByText("Table"));
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?view=table&page=2");
  });

  it("the table shows rank, title, year, critics and ownership, and a row opens its details", async () => {
    setup({ query: q({ view: "table" }), ownership: { m1: owned({ ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" }) } });
    const table = screen.getByRole("table");
    expect(within(table).getByText("120")).toBeInTheDocument();
    expect(within(table).getByText("RT 88%")).toBeInTheDocument();
    expect(within(table).getByRole("button", { name: "Heat: owned, Apple TV" })).toBeInTheDocument();
    await userEvent.click(within(table).getByText("Heat"));
    expect(await screen.findByText("Heat (1995)")).toBeInTheDocument();
  });

  it("pages through a long result", async () => {
    setup({ total: 100, catalogSize: 3000 });
    await userEvent.click(screen.getByTitle("3"));
    expect(router.push).toHaveBeenLastCalledWith("/media/movies/catalog?page=3");
  });

  it("opens an item's details: poster, runtime, genres, critics, my tier and rank, ownership and its TMDB page", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValue({
      ok: true,
      tier: "LOVE",
      rank: 3,
      lastChange: { status: "OWNED", source: "IMPORT", updatedAt: "2026-11-20T10:00:00Z", updatedBy: "Sam Smith" },
      lists: [{ id: "l1", name: "Movie night" }],
    });
    setup({ ownership: { m1: owned() } });
    await userEvent.click(screen.getByRole("button", { name: /^Heat(?!:)/ }));
    const drawer = await screen.findByRole("dialog");
    expect(itemDetailsAction).toHaveBeenCalledWith("movies", "m1");
    expect(within(drawer).getByText("Heat (1995)")).toBeInTheDocument();
    expect(within(drawer).getByText("2h 50m")).toBeInTheDocument();
    expect(within(drawer).getByText("Crime, Drama")).toBeInTheDocument();
    expect(within(drawer).getByText("Rotten Tomatoes 88% · Metascore 76 · IMDb 8.3")).toBeInTheDocument();
    expect(within(drawer).getByText("#120")).toBeInTheDocument();
    expect(await within(drawer).findByText("Love it · #3 in my ranking")).toBeInTheDocument();
    expect(within(drawer).getByText("Marked owned by Sam Smith in an import on Nov 20, 2026")).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Heat: owned, 4K disc · Movies Anywhere" })).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: "Movie night" })).toHaveAttribute("href", "/lists/l1");
    expect(within(drawer).getByRole("button", { name: "Add Heat to a list" })).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: "Open on TMDB" })).toHaveAttribute("href", "https://www.themoviedb.org/movie/949");
    await userEvent.click(within(drawer).getByRole("button", { name: "Close" }));
  });

  it("details for an item with nothing known, not ranked, not owned", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValue({ ok: true, tier: null, rank: null, lastChange: { status: "NOT_OWNED", source: "MANUAL", updatedAt: "2026-11-21T10:00:00Z", updatedBy: null }, lists: [] });
    setup();
    await userEvent.click(screen.getByRole("button", { name: /^Nothing Known(?! )/ }));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByText("No critic scores yet")).toBeInTheDocument();
    expect(await within(drawer).findByText("Not sorted yet")).toBeInTheDocument();
    expect(within(drawer).getByText("Marked not owned on Nov 21, 2026")).toBeInTheDocument();
    expect(within(drawer).queryByText("Year")).toBeNull();
    expect(within(drawer).queryByText("Runtime")).toBeNull();
    expect(within(drawer).queryByText("Genres")).toBeNull();
    expect(within(drawer).queryByRole("link")).toBeNull();
  });

  it("a tier without a rank, and details that couldn't load, show what they can", async () => {
    vi.mocked(itemDetailsAction).mockResolvedValueOnce({ ok: true, tier: "SKIP", rank: null, lastChange: null, lists: [] });
    const { unmount } = setup();
    await userEvent.click(screen.getByRole("button", { name: /^Heat(?!:)/ }));
    expect(await screen.findByText("Haven't seen / not for me")).toBeInTheDocument();
    unmount();
    vi.mocked(itemDetailsAction).mockResolvedValueOnce({ ok: false, error: "x" });
    setup();
    await userEvent.click(screen.getByRole("button", { name: /^Heat(?!:)/ }));
    await screen.findByRole("dialog");
    expect(document.querySelector(".ant-skeleton")).not.toBeNull();
  });

  it("closing the drawer before the details arrive is fine", async () => {
    let release!: () => void;
    vi.mocked(itemDetailsAction).mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true, tier: null, rank: null, lastChange: null, lists: [] }))));
    setup();
    await userEvent.click(screen.getByRole("button", { name: /^Heat(?!:)/ }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close" }));
    release();
    await waitFor(() => expect(itemDetailsAction).toHaveBeenCalledTimes(1));
  });

  it("marking an item owned shows at once, and opens where it's owned; a fresh page replaces local changes", async () => {
    vi.mocked(setOwnershipAction).mockResolvedValueOnce({ ok: true, ownership: owned({ ownedOn: [], bestFormat: null }) });
    const { rerender } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Mark Heat owned" }));
    expect(setOwnershipAction).toHaveBeenCalledWith("movies", "m1", { owned: true, ownedOn: [] });
    expect(await screen.findByRole("button", { name: "Heat: owned, Owned" })).toBeInTheDocument();
    expect(await screen.findByText("Where does the household own it?")).toBeInTheDocument();
    rerender(
      <App>
        <CatalogClient type="MOVIE" slug="movies" query={q()} total={2} catalogSize={2} items={[card(), bare]} ownership={{}} />
      </App>
    );
    expect(screen.getByRole("button", { name: "Mark Heat owned" })).toBeInTheDocument();
  });

  it("an ownership change in the drawer updates the card too, and reloads the details", async () => {
    vi.mocked(setOwnershipAction).mockResolvedValueOnce({ ok: true, ownership: null });
    setup({ ownership: { m1: owned() } });
    await userEvent.click(screen.getByRole("button", { name: /^Heat(?!:)/ }));
    const drawer = await screen.findByRole("dialog");
    await userEvent.click(within(drawer).getByRole("button", { name: "Heat: owned, 4K disc · Movies Anywhere" }));
    await userEvent.click((await screen.findAllByRole("button", { name: "Not owned" })).at(-1)!);
    await waitFor(() => expect(setOwnershipAction).toHaveBeenCalledWith("movies", "m1", { owned: false }));
    await waitFor(() => expect(within(drawer).getByRole("button", { name: "Mark Heat owned" })).toBeInTheDocument());
    await waitFor(() => expect(itemDetailsAction).toHaveBeenCalledTimes(2));
    expect(screen.getAllByRole("button", { name: "Mark Heat owned" }).length).toBeGreaterThanOrEqual(2);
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
