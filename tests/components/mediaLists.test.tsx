// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(app)/media/listActions", () => ({
  addToMediaListAction: vi.fn(),
  createMediaListAction: vi.fn(),
  importMediaListAction: vi.fn(),
  listsForItemAction: vi.fn(),
  removeFromMediaListAction: vi.fn(),
  searchCatalogAction: vi.fn(),
  setMediaOrderAction: vi.fn(),
}));
vi.mock("@/app/(app)/lists/actions", () => ({ reorderItemsAction: vi.fn(), setSortModeAction: vi.fn() }));
vi.mock("@/app/(app)/lists/[id]/ListSharingModal", () => ({
  default: (p: any) =>
    p.open ? (
      <div>
        sharing dialog <button onClick={p.onClose}>close sharing</button>
      </div>
    ) : null,
}));
const dnd = vi.hoisted(() => ({ onDragEnd: null as null | ((e: unknown) => void) }));
vi.mock("@dnd-kit/core", async (orig) => {
  const real = await orig<typeof import("@dnd-kit/core")>();
  return { ...real, DndContext: (p: any) => ((dnd.onDragEnd = p.onDragEnd), <real.DndContext {...p} />) };
});

import MediaListClient from "@/app/(app)/lists/[id]/MediaListClient";
import MyListsClient from "@/app/(app)/media/[type]/lists/MyListsClient";
import MediaAddToList from "@/components/MediaAddToList";
import MediaIcon from "@/components/MediaIcon";
import * as actions from "@/app/(app)/media/listActions";
import { reorderItemsAction, setSortModeAction } from "@/app/(app)/lists/actions";
import type { MediaListRow } from "@/lib/media/lists";

const card = (n: number) => ({
  id: `m${n}`, title: `Movie ${n}`, year: 2000 + n, posterPath: null, runtimeMin: null, genres: [], tmdbId: n, imdbId: null,
  catalogRank: n, referenceScore: null, rtCriticScore: n === 1 ? 90 : null, metascore: null, imdbRating: null,
});
const row = (n: number): MediaListRow => ({ listItemId: `i${n}`, item: card(n), owned: n === 1 ? { ownedOn: ["DISC"], bestFormat: "BLURAY" } : null, rating: 1500, comparisonCount: 0 });
const rows = [row(1), row(2), row(3)];
type Props = React.ComponentProps<typeof MediaListClient>;
const sharing = { householdName: "The Smiths", sharedWithHousehold: false, shares: [], candidates: [], publicUrl: null };
const setup = (over: Partial<Props> = {}) =>
  render(
    <App>
      <MediaListClient
        listId="l1"
        listName="Movie night"
        type="MOVIE"
        order="RANKING"
        sortMode="MANUAL"
        canEdit
        isOwner
        ownerFirstName="Sam"
        visibility="PERSONAL"
        ownerName={null}
        sharing={sharing}
        rows={rows}
        {...over}
      />
    </App>
  );
const titles = () => [...document.querySelectorAll(".media-list-row .media-ranking-title")].map((e) => e.firstChild?.textContent);
const upload = (text: string) => userEvent.upload(document.querySelector('input[type="file"]') as HTMLInputElement, new File([text], "list.csv", { type: "text/csv" }));

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(actions)) vi.mocked(fn).mockResolvedValue({ ok: true } as never);
});

describe("MediaListClient", () => {
  it("shows the items in the list's order with posters, ranks, critic scores and the household's ownership", () => {
    setup();
    expect(titles()).toEqual(["Movie 1", "Movie 2", "Movie 3"]);
    expect(screen.getByText("Blu-ray disc")).toBeInTheDocument();
    expect(screen.getByText("2001 · RT 90%")).toBeInTheDocument();
    expect(screen.getByText("Personal")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Export CSV/ })).toHaveAttribute("href", "/lists/l1/export");
    expect(screen.queryByRole("button", { name: /^Drag/ })).toBeNull();
  });

  it("the owner chooses the order: following their ranking, or its own", async () => {
    setup();
    await userEvent.click(screen.getByText("Own order"));
    expect(actions.setMediaOrderAction).toHaveBeenCalledWith("l1", "LIST");
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it("says why an action couldn't be done", async () => {
    vi.mocked(actions.setMediaOrderAction).mockResolvedValue({ ok: false, error: "Only the list's owner can do that" });
    setup();
    await userEvent.click(screen.getByText("Own order"));
    expect(await screen.findByText("Only the list's owner can do that")).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("someone else sees whose ranking order it's in, or that it has its own", () => {
    const { unmount } = setup({ isOwner: false, ownerName: "Sam Smith" });
    expect(screen.getByText("In Sam's ranking order")).toBeInTheDocument();
    expect(screen.getByText("Sam Smith's list")).toBeInTheDocument();
    unmount();
    const again = setup({ isOwner: false, ownerFirstName: null });
    expect(screen.getByText("In its owner's ranking order")).toBeInTheDocument();
    again.unmount();
    setup({ isOwner: false, order: "LIST" });
    expect(screen.getByText("In the list's own order")).toBeInTheDocument();
  });

  it("a view-only reader can't add, remove, import or reorder", () => {
    setup({ canEdit: false, isOwner: false, sharing: null, order: "LIST" });
    expect(screen.getByText("View only")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Add a movie" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Import CSV/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Share/ })).toBeNull();
    expect(screen.queryByText("Drag")).toBeNull();
  });

  it("adds a movie found in the catalog, and removes one", async () => {
    vi.mocked(actions.searchCatalogAction).mockResolvedValue({ ok: true, items: [card(7), { ...card(8), year: null }] });
    setup();
    await userEvent.type(screen.getByRole("combobox", { name: "Add a movie" }), "Mov");
    await waitFor(() => expect(actions.searchCatalogAction).toHaveBeenLastCalledWith("movies", "Mov"));
    await userEvent.click(await screen.findByTitle("Movie 7 (2007)"));
    expect(screen.getByTitle("Movie 8")).toBeInTheDocument();
    expect(actions.addToMediaListAction).toHaveBeenCalledWith("l1", "m7");
    await userEvent.click(screen.getByRole("button", { name: "Remove Movie 2" }));
    expect(actions.removeFromMediaListAction).toHaveBeenCalledWith("l1", "m2");
  });

  it("a failed search finds nothing", async () => {
    vi.mocked(actions.searchCatalogAction).mockResolvedValue({ ok: false, error: "x" });
    setup();
    await userEvent.type(screen.getByRole("combobox", { name: "Add a movie" }), "z");
    await waitFor(() => expect(actions.searchCatalogAction).toHaveBeenCalled());
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("in its own order: drag (saved), switch to pairwise after a confirmation, and Prioritize", async () => {
    vi.mocked(reorderItemsAction).mockResolvedValue(undefined);
    const { unmount } = setup({ order: "LIST" });
    expect(screen.getByRole("button", { name: "Drag Movie 3" })).toBeInTheDocument();
    dnd.onDragEnd!({ active: { id: "i3" }, over: { id: "i1" } });
    await waitFor(() => expect(reorderItemsAction).toHaveBeenCalledWith("l1", ["i3", "i1", "i2"]));
    expect(titles()[0]).toBe("Movie 3");
    dnd.onDragEnd!({ active: { id: "i3" }, over: { id: "i3" } });
    dnd.onDragEnd!({ active: { id: "i3" }, over: null });
    expect(reorderItemsAction).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByText("Pairwise"));
    expect(await screen.findByText(/every movie starts equal/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Switch" }));
    await waitFor(() => expect(setSortModeAction).toHaveBeenCalledWith("l1", "PAIRWISE"));
    unmount();
    setup({ order: "LIST", sortMode: "PAIRWISE" });
    expect(screen.getByRole("link", { name: /Prioritize/ })).toHaveAttribute("href", "/lists/l1/compare");
    expect(screen.queryByRole("button", { name: /^Drag/ })).toBeNull();
  });

  it("switching back to dragging, and reporting what fails", async () => {
    vi.mocked(setSortModeAction).mockRejectedValue(new Error("Nope"));
    vi.mocked(reorderItemsAction).mockRejectedValue(new Error("The list changed"));
    setup({ order: "LIST", sortMode: "PAIRWISE", rows: [row(1)] });
    expect(screen.queryByRole("link", { name: /Prioritize/ })).toBeNull();
    await userEvent.click(screen.getByText("Drag"));
    expect(await screen.findByText(/dragging is turned on/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Switch" }));
    expect(await screen.findByText("Nope")).toBeInTheDocument();
  });

  it("puts a drag back when it can't be saved", async () => {
    vi.mocked(reorderItemsAction).mockRejectedValue(new Error("The list changed"));
    setup({ order: "LIST" });
    dnd.onDragEnd!({ active: { id: "i3" }, over: { id: "i1" } });
    expect(await screen.findByText("The list changed")).toBeInTheDocument();
    expect(titles()[0]).toBe("Movie 1");
  });

  it("a failure that isn't an error still says something", async () => {
    vi.mocked(reorderItemsAction).mockRejectedValue("odd");
    vi.mocked(setSortModeAction).mockRejectedValue("odd");
    setup({ order: "LIST" });
    dnd.onDragEnd!({ active: { id: "i3" }, over: { id: "i1" } });
    expect(await screen.findByText("Something went wrong")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Pairwise"));
    await userEvent.click(await screen.findByRole("button", { name: "Switch" }));
    await waitFor(() => expect(screen.getAllByText("Something went wrong").length).toBeGreaterThanOrEqual(1));
  });

  it("takes a fresh list from the server", () => {
    const { rerender } = setup();
    rerender(
      <App>
        <MediaListClient listId="l1" listName="Movie night" type="MOVIE" order="RANKING" sortMode="MANUAL" canEdit isOwner ownerFirstName="Sam" visibility="PERSONAL" ownerName={null} sharing={sharing} rows={[row(3)]} />
      </App>
    );
    expect(titles()).toEqual(["Movie 3"]);
  });

  it("says when the list is empty, differently for readers", () => {
    const { unmount } = setup({ rows: [] });
    expect(screen.getByText("No movies on this list yet. Add them here, or from any movie in the catalog.")).toBeInTheDocument();
    unmount();
    setup({ rows: [], canEdit: false });
    expect(screen.getByText("No movies on this list yet.")).toBeInTheDocument();
  });

  it("opens the sharing dialog", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /Share/ }));
    expect(screen.getByText(/sharing dialog/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "close sharing" }));
    expect(screen.queryByText(/sharing dialog/)).toBeNull();
  });

  it("imports TMDB ids, saying what was added, skipped, unknown and wrong", async () => {
    vi.mocked(actions.importMediaListAction)
      .mockResolvedValueOnce({ ok: true, added: 2, skipped: 1, unknown: [404, 405], errors: [{ row: 3, column: "tmdb_id", message: "is required" }] })
      .mockResolvedValueOnce({ ok: true, added: 1, skipped: 0, unknown: [], errors: [] })
      .mockResolvedValueOnce({ ok: false, error: 'The file needs a "tmdb_id" column' });
    setup();
    await userEvent.click(screen.getByRole("button", { name: /Import CSV/ }));
    const dialog = await screen.findByRole("dialog");
    await upload("tmdb_id\n1");
    expect(await within(dialog).findByText("Added 2. 1 already on the list. not in the catalog: 404, 405. row 3: tmdb_id is required.")).toBeInTheDocument();
    expect(actions.importMediaListAction).toHaveBeenCalledWith("l1", "tmdb_id\n1");
    await upload("tmdb_id\n2");
    expect(await within(dialog).findByText("Added 1.")).toBeInTheDocument();
    await upload("title\nx");
    expect(await screen.findByText('The file needs a "tmdb_id" column')).toBeInTheDocument();
    expect(within(dialog).queryByText("Added 1.")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  });
});

describe("MyListsClient", () => {
  const lists = [
    { id: "l1", name: "Movie night", count: 1, order: "RANKING" as const, visibility: "PERSONAL" as const, owner: null, canEdit: true },
    { id: "l2", name: "Theirs", count: 4, order: "LIST" as const, visibility: "SHARED" as const, owner: "Pat Ray", canEdit: false },
  ];
  const mine = (l = lists) =>
    render(
      <App>
        <MyListsClient type="MOVIE" slug="movies" lists={l} />
      </App>
    );

  it("lists the person's lists with what's in them, their order and who sees them", () => {
    mine();
    expect(screen.getByRole("link", { name: /Movie night/ })).toHaveAttribute("href", "/lists/l1");
    expect(screen.getByText("· 1 movie")).toBeInTheDocument();
    expect(screen.getByText("· 4 movies")).toBeInTheDocument();
    expect(screen.getByText("Follows the ranking")).toBeInTheDocument();
    expect(screen.getByText("Own order · Pat Ray's · View only")).toBeInTheDocument();
  });

  it("says when there are none", () => {
    mine([]);
    expect(screen.getByText("No movie lists yet.")).toBeInTheDocument();
  });

  it("makes a new list and opens it; says why when it can't", async () => {
    vi.mocked(actions.createMediaListAction).mockResolvedValueOnce({ ok: false, error: "Give the list a name" }).mockResolvedValueOnce({ ok: true, id: "new" });
    mine();
    await userEvent.click(screen.getByRole("button", { name: "New list" }));
    const create = screen.getByRole("button", { name: "Create" });
    expect(create).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "List name" }), "Movie night{Enter}");
    expect(await screen.findByText("Give the list a name")).toBeInTheDocument();
    await userEvent.click(create);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/lists/new"));
    expect(actions.createMediaListAction).toHaveBeenCalledWith("movies", "Movie night");
  });

  it("Enter in an empty name does nothing", async () => {
    mine();
    await userEvent.click(screen.getByRole("button", { name: "New list" }));
    await userEvent.type(screen.getByRole("textbox", { name: "List name" }), "{Enter}");
    expect(actions.createMediaListAction).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  });
});

describe("MediaAddToList", () => {
  const add = (label = false) =>
    render(
      <App>
        <MediaAddToList slug="movies" itemId="m1" title="Heat" label={label} />
      </App>
    );

  it("opens the person's lists, ticked where the movie already is; ticking adds, unticking takes it off", async () => {
    vi.mocked(actions.listsForItemAction).mockResolvedValue({ ok: true, lists: [{ id: "l1", name: "Movie night", has: true }, { id: "l2", name: "Best", has: false }] });
    add();
    await userEvent.click(screen.getByRole("button", { name: "Add Heat to a list" }));
    expect(actions.listsForItemAction).toHaveBeenCalledWith("movies", "m1");
    const best = await screen.findByRole("checkbox", { name: "Best" });
    expect(screen.getByRole("checkbox", { name: "Movie night" })).toBeChecked();
    await userEvent.click(best);
    expect(actions.addToMediaListAction).toHaveBeenCalledWith("l2", "m1");
    await waitFor(() => expect(best).toBeChecked());
    await userEvent.click(screen.getByRole("checkbox", { name: "Movie night" }));
    expect(actions.removeFromMediaListAction).toHaveBeenCalledWith("l1", "m1");
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Movie night" })).not.toBeChecked());
  });

  it("says when it couldn't be taken off a list, and leaves it ticked", async () => {
    vi.mocked(actions.listsForItemAction).mockResolvedValue({ ok: true, lists: [{ id: "l1", name: "Movie night", has: true }] });
    vi.mocked(actions.removeFromMediaListAction).mockResolvedValue({ ok: false, error: "List not found" });
    add();
    await userEvent.click(screen.getByRole("button", { name: "Add Heat to a list" }));
    await userEvent.click(await screen.findByRole("checkbox", { name: "Movie night" }));
    expect(await screen.findByText("List not found")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Movie night" })).toBeChecked();
  });

  it("makes a new list with the movie on it", async () => {
    vi.mocked(actions.listsForItemAction).mockResolvedValue({ ok: true, lists: [] });
    vi.mocked(actions.createMediaListAction).mockResolvedValue({ ok: true, id: "new" });
    add(true);
    await userEvent.click(screen.getByRole("button", { name: "Add Heat to a list" }));
    expect(await screen.findByText("You have no lists of these yet.")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "New list name" }), " Crime night {Enter}");
    await waitFor(() => expect(actions.createMediaListAction).toHaveBeenCalledWith("movies", " Crime night "));
    expect(actions.addToMediaListAction).toHaveBeenCalledWith("new", "m1");
    expect(await screen.findByRole("checkbox", { name: "Crime night" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "New list name" })).toHaveValue("");
  });

  it("says what went wrong loading, toggling or creating", async () => {
    vi.mocked(actions.listsForItemAction).mockResolvedValueOnce({ ok: false, error: "Load failed" });
    const { unmount } = add();
    await userEvent.click(screen.getByRole("button", { name: "Add Heat to a list" }));
    expect(await screen.findByText("Load failed")).toBeInTheDocument();
    unmount();

    vi.mocked(actions.listsForItemAction).mockResolvedValue({ ok: true, lists: [{ id: "l1", name: "Movie night", has: false }] });
    vi.mocked(actions.addToMediaListAction).mockResolvedValueOnce({ ok: false, error: "It's already on this list" });
    vi.mocked(actions.createMediaListAction).mockResolvedValueOnce({ ok: false, error: "Give the list a name" }).mockResolvedValueOnce({ ok: true, id: "n2" });
    vi.mocked(actions.addToMediaListAction).mockResolvedValueOnce({ ok: false, error: "Couldn't add it" });
    add();
    await userEvent.click(screen.getByRole("button", { name: "Add Heat to a list" }));
    await userEvent.click(await screen.findByRole("checkbox", { name: "Movie night" }));
    expect(await screen.findByText("It's already on this list")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Movie night" })).not.toBeChecked();
    const name = screen.getByRole("textbox", { name: "New list name" });
    await userEvent.type(name, "x");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Give the list a name")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Couldn't add it")).toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, "{Enter}");
    expect(actions.createMediaListAction).toHaveBeenCalledTimes(2);
  });
});

describe("MediaIcon", () => {
  it("is the category's icon, labelled", () => {
    render(<MediaIcon type="MOVIE" />);
    expect(screen.getByRole("img", { name: "Movies list" })).toBeInTheDocument();
  });
});
