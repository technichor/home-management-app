// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(app)/media/actions", () => ({ setOwnershipAction: vi.fn(), previewOwnershipImportAction: vi.fn(), applyOwnershipImportAction: vi.fn() }));

import MediaOwnershipControl from "@/components/MediaOwnershipControl";
import ImportExportClient from "@/app/(app)/media/[type]/import-export/ImportExportClient";
import type { OwnershipView } from "@/lib/media/ownership";
import type { ImportPlan } from "@/lib/media/ownershipImport";
import { applyOwnershipImportAction, previewOwnershipImportAction, setOwnershipAction } from "@/app/(app)/media/actions";

const view = (over: Partial<OwnershipView> = {}): OwnershipView => ({ ownedOn: ["DISC"], bestFormat: "BLURAY", source: "MANUAL", updatedBy: null, updatedAt: "2026-11-20T00:00:00Z", ...over });

beforeEach(() => vi.clearAllMocks());

describe("MediaOwnershipControl", () => {
  const onChange = vi.fn();
  const control = (ownership: OwnershipView | null) =>
    render(
      <App>
        <MediaOwnershipControl type="MOVIE" slug="movies" itemId="m1" title="Heat" ownership={ownership} onChange={onChange} />
      </App>
    );

  it("one tap marks it owned and opens where it's owned", async () => {
    vi.mocked(setOwnershipAction).mockResolvedValue({ ok: true, ownership: view({ ownedOn: [], bestFormat: null }) });
    const { rerender } = control(null);
    await userEvent.click(screen.getByRole("button", { name: "Mark Heat owned" }));
    expect(setOwnershipAction).toHaveBeenCalledWith("movies", "m1", { owned: true, ownedOn: [] });
    expect(onChange).toHaveBeenCalledWith(view({ ownedOn: [], bestFormat: null }));
    rerender(
      <App>
        <MediaOwnershipControl type="MOVIE" slug="movies" itemId="m1" title="Heat" ownership={view({ ownedOn: [], bestFormat: null })} onChange={onChange} />
      </App>
    );
    expect(await screen.findByText("Where does the household own it?")).toBeInTheDocument();
  });

  it("says why it couldn't be marked owned", async () => {
    vi.mocked(setOwnershipAction).mockResolvedValue({ ok: false, error: "That movie isn't in the catalog" });
    control(null);
    await userEvent.click(screen.getByRole("button", { name: "Mark Heat owned" }));
    expect(await screen.findByText("That movie isn't in the catalog")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("picking platforms saves them (a disc keeps its format; leaving disc drops it)", async () => {
    vi.mocked(setOwnershipAction).mockResolvedValue({ ok: true, ownership: view() });
    control(view());
    await userEvent.click(screen.getByRole("button", { name: "Heat: owned, Blu-ray disc" }));
    const pop = await screen.findByRole("tooltip");
    await userEvent.click(within(pop).getByLabelText("Apple TV"));
    expect(setOwnershipAction).toHaveBeenLastCalledWith("movies", "m1", { owned: true, ownedOn: ["DISC", "APPLE_TV"], discFormat: "BLURAY" });
    await userEvent.click(within(pop).getByLabelText("Disc"));
    expect(setOwnershipAction).toHaveBeenLastCalledWith("movies", "m1", { owned: true, ownedOn: [], discFormat: null });
  });

  it("a disc's format is chosen from the type's disc formats", async () => {
    vi.mocked(setOwnershipAction).mockResolvedValue({ ok: true, ownership: view({ bestFormat: "UHD_BLURAY" }) });
    control(view({ bestFormat: null }));
    await userEvent.click(screen.getByRole("button", { name: "Heat: owned, Disc" }));
    const pop = await screen.findByRole("tooltip");
    expect(within(pop).queryByLabelText("Digital")).toBeNull();
    await userEvent.click(within(pop).getByLabelText("4K UHD"));
    expect(setOwnershipAction).toHaveBeenCalledWith("movies", "m1", { owned: true, ownedOn: ["DISC"], discFormat: "UHD_BLURAY" });
  });

  it("digital only has no disc format to pick", async () => {
    control(view({ ownedOn: ["PRIME_VIDEO"], bestFormat: "DIGITAL" }));
    await userEvent.click(screen.getByRole("button", { name: "Heat: owned, Prime Video" }));
    const pop = await screen.findByRole("tooltip");
    expect(within(pop).queryByLabelText("Blu-ray")).toBeNull();
  });

  it("Not owned undoes it and closes; a failure keeps it open", async () => {
    vi.mocked(setOwnershipAction).mockResolvedValueOnce({ ok: false, error: "Try again" }).mockResolvedValueOnce({ ok: true, ownership: null });
    control(view());
    await userEvent.click(screen.getByRole("button", { name: "Heat: owned, Blu-ray disc" }));
    const pop = await screen.findByRole("tooltip");
    await userEvent.click(within(pop).getByRole("button", { name: "Not owned" }));
    expect(await screen.findByText("Try again")).toBeInTheDocument();
    await userEvent.click(within(pop).getByRole("button", { name: "Not owned" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
    expect(setOwnershipAction).toHaveBeenLastCalledWith("movies", "m1", { owned: false });
  });
});

const plan = (over: Partial<ImportPlan> = {}): ImportPlan => ({
  fileError: null,
  changes: [
    { itemId: "a", title: "Heat", year: 1995, kind: "owned", ownedOn: ["DISC"], bestFormat: "UHD_BLURAY" },
    { itemId: "b", title: "Alien", year: null, kind: "changed", ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL" },
    { itemId: "c", title: "Jaws", year: 1975, kind: "notOwned", ownedOn: [], bestFormat: null },
  ],
  counts: { owned: 1, changed: 1, notOwned: 1, unchanged: 4, notInCatalog: 1, invalid: 1 },
  errors: [{ row: 7, column: "status", message: 'must be OWNED or NOT_OWNED, not "MAYBE"' }],
  notInCatalog: [{ row: 6, tmdbId: 99999, imdbId: null, title: "Unknown", year: "2000", status: "OWNED", ownedOn: ["DISC"], bestFormat: "DVD" }],
  ...over,
});
const history = [
  { id: "i1", fileName: "owned.csv", at: "2026-11-24T10:00:00Z", by: "Sam Smith", counts: { owned: 2, changed: 1, notOwned: 0, unchanged: 5, notInCatalog: 1, invalid: 2 } },
  { id: "i2", fileName: "again.csv", at: "2026-11-25T10:00:00Z", by: null, counts: { owned: 0, changed: 0, notOwned: 0, unchanged: 8, notInCatalog: 0, invalid: 0 } },
];
const page = (h = history) =>
  render(
    <App>
      <ImportExportClient type="MOVIE" slug="movies" history={h} />
    </App>
  );
const upload = (text = "csv text", name = "owned.csv") => userEvent.upload(document.querySelector('input[type="file"]') as HTMLInputElement, new File([text], name, { type: "text/csv" }));

describe("ImportExportClient", () => {
  it("offers the exports, and lists recent imports with what they changed", () => {
    page();
    expect(screen.getByRole("link", { name: /Household ownership/ })).toHaveAttribute("href", "/media/movies/import-export/ownership");
    expect(screen.getByRole("link", { name: /My ranking/ })).toHaveAttribute("href", "/media/movies/rank/export");
    expect(screen.getByText("2 owned, 1 changed, 0 not owned, 5 unchanged, 1 not in catalog, 2 invalid")).toBeInTheDocument();
    expect(screen.getByText("Sam Smith")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("says when there are no imports yet", () => {
    page([]);
    expect(screen.getByText("No imports yet.")).toBeInTheDocument();
  });

  it("previews a file in plain words, with what's not in the catalog and the bad rows, then applies it", async () => {
    vi.mocked(previewOwnershipImportAction).mockResolvedValue({ ok: true, plan: plan() });
    vi.mocked(applyOwnershipImportAction).mockResolvedValue({ ok: true, counts: plan().counts });
    page();
    await upload("the,file", "owned.csv");
    await waitFor(() => expect(previewOwnershipImportAction).toHaveBeenCalledWith("movies", "the,file", false));
    expect(await screen.findByText(/This import would change 3 movies: 1 newly owned, 1 with a different format or place, 1 now not owned. 4 unchanged./)).toBeInTheDocument();
    expect(screen.getByText("Newly owned (1)")).toBeInTheDocument();
    expect(screen.getByText("· 4K disc")).toBeInTheDocument();
    expect(screen.getByText("Format or place changes (1)")).toBeInTheDocument();
    expect(screen.getByText("Now not owned (1)")).toBeInTheDocument();
    expect(screen.getByText("1 row isn't in the catalog and will be skipped.")).toBeInTheDocument();
    expect(screen.getByText('Row 7, column status: must be OWNED or NOT_OWNED, not "MAYBE"')).toBeInTheDocument();
    expect(screen.getByText("1 row has a problem and will be skipped")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Apply 3 changes" }));
    await waitFor(() => expect(applyOwnershipImportAction).toHaveBeenCalledWith("movies", "the,file", "owned.csv", false));
    expect(await screen.findByText("Import applied: 1 newly owned, 1 changed, 1 now not owned.")).toBeInTheDocument();
    expect(router.refresh).toHaveBeenCalled();
    expect(screen.queryByText("Newly owned (1)")).toBeNull();
  });

  it("downloads the rows that aren't in the catalog", async () => {
    vi.mocked(previewOwnershipImportAction).mockResolvedValue({ ok: true, plan: plan() });
    const created: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => (created.push(b), "blob:x")) as never;
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    page();
    await upload();
    await userEvent.click(await screen.findByRole("button", { name: /Download/ }));
    expect(click).toHaveBeenCalled();
    expect(await created[0].text()).toBe("media_type,tmdb_id,imdb_id,title,year,status,owned_on,best_format\r\nMOVIE,99999,,Unknown,2000,OWNED,DISC,DVD");
    click.mockRestore();
  });

  it("re-previews when 'treat missing as not owned' is ticked, and long lists are cut short", async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ itemId: `n${i}`, title: `Gone ${i}`, year: null, kind: "notOwned" as const, ownedOn: [], bestFormat: null }));
    vi.mocked(previewOwnershipImportAction)
      .mockResolvedValueOnce({ ok: true, plan: plan({ changes: [], counts: { owned: 0, changed: 0, notOwned: 0, unchanged: 1, notInCatalog: 0, invalid: 0 }, errors: [], notInCatalog: [] }) })
      .mockResolvedValueOnce({ ok: true, plan: plan({ changes: many, counts: { owned: 0, changed: 0, notOwned: 10, unchanged: 1, notInCatalog: 0, invalid: 0 }, errors: [], notInCatalog: [] }) });
    page();
    const tick = screen.getByRole("checkbox", { name: "Treat movies missing from this file as not owned" });
    await upload();
    expect(await screen.findByText("Nothing would change: all 1 movies in the file match what the household has.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nothing to apply" })).toBeDisabled();
    await userEvent.click(tick);
    await waitFor(() => expect(previewOwnershipImportAction).toHaveBeenLastCalledWith("movies", "csv text", true));
    expect(await screen.findByText("Now not owned (10)")).toBeInTheDocument();
    expect(screen.getByText("and 2 more")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply 10 changes" })).toBeEnabled();
  });

  it("ticking the box before choosing a file previews nothing; one change reads as one", async () => {
    vi.mocked(previewOwnershipImportAction).mockResolvedValue({
      ok: true,
      plan: plan({ changes: [plan().changes[0]], counts: { owned: 1, changed: 0, notOwned: 0, unchanged: 0, notInCatalog: 2, invalid: 2 }, errors: [{ row: 2, column: "a", message: "x" }, { row: 3, column: "b", message: "y" }] }),
    });
    page();
    await userEvent.click(screen.getByRole("checkbox", { name: /Treat movies missing/ }));
    expect(previewOwnershipImportAction).not.toHaveBeenCalled();
    await upload();
    expect(await screen.findByText(/This import would change 1 movie:/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply 1 change" })).toBeInTheDocument();
    expect(screen.getByText("2 rows aren't in the catalog and will be skipped.")).toBeInTheDocument();
    expect(screen.getByText("2 rows have problems and will be skipped")).toBeInTheDocument();
  });

  it("shows a rejected file's reason, and a failed apply's, and Cancel starts over", async () => {
    vi.mocked(previewOwnershipImportAction).mockResolvedValueOnce({ ok: false, error: 'The file has no "status" column' }).mockResolvedValue({ ok: true, plan: plan() });
    vi.mocked(applyOwnershipImportAction).mockResolvedValue({ ok: false, error: "Something changed" });
    page();
    await upload();
    expect(await screen.findByText('The file has no "status" column')).toBeInTheDocument();
    await upload("better", "better.csv");
    await userEvent.click(await screen.findByRole("button", { name: "Apply 3 changes" }));
    expect(await screen.findByText("Something changed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Newly owned (1)")).toBeNull();
    expect(screen.getByRole("button", { name: /Choose CSV file/ })).toBeInTheDocument();
  });
});
