// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/media/movies/catalog",
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT:${to}`);
  }),
}));
vi.mock("@/lib/media/access", () => ({ pageMediaMember: vi.fn(async () => ({ id: "u1", householdId: "h1" })) }));
vi.mock("@/lib/media/ranking", async (orig) => ({ ...(await orig<typeof import("@/lib/media/ranking")>()), tierCounts: vi.fn(async () => ({ LOVE: 1, LIKE: 0, OKAY: 0, NOT_FOR_ME: 0, NOT_SEEN: 0, SKIP: 0, UNSORTED: 9 })), rankingVersion: vi.fn(async () => 6) }));
vi.mock("@/lib/media/rankingViews", async (orig) => ({ ...(await orig<typeof import("@/lib/media/rankingViews")>()), triageQueue: vi.fn(async () => []), rankedItems: vi.fn() }));
vi.mock("@/app/(app)/media/[type]/rank/sort/TriageClient", () => ({ default: (p: any) => ((seen.triage = p), <div>triage client</div>) }));
vi.mock("@/app/(app)/media/[type]/rank/compare/MediaCompareClient", () => ({ default: (p: any) => ((seen.compare = p), <div>compare client</div>) }));
vi.mock("@/app/(app)/media/[type]/rank/BoardClient", () => ({ default: (p: any) => ((seen.board = p), <div>board client</div>) }));
vi.mock("@/lib/db", () => ({ prisma: { mediaItem: { count: vi.fn(), findMany: vi.fn() }, mediaRankingEntry: { count: vi.fn(), findMany: vi.fn() }, list: { findMany: vi.fn() } } }));
vi.mock("@/app/(app)/media/[type]/lists/MyListsClient", () => ({ default: (p: any) => ((seen.myLists = p), <div>my lists client</div>) }));
vi.mock("@/lib/media/ownership", async (orig) => ({ ...(await orig<typeof import("@/lib/media/ownership")>()), householdOwnership: vi.fn(async () => new Map()) }));
vi.mock("@/lib/media/ownershipImport", () => ({ recentImports: vi.fn(async () => [{ id: "i1" }]) }));
vi.mock("@/app/(app)/media/[type]/import-export/ImportExportClient", () => ({ default: (p: any) => ((seen.importExport = p), <div>import export client</div>) }));
const seen: Record<string, any> = {};
vi.mock("@/app/(app)/media/[type]/catalog/CatalogClient", () => ({ default: (p: any) => ((seen.catalog = p), <div>catalog client</div>) }));

import { pageMediaMember } from "@/lib/media/access";
import { householdOwnership } from "@/lib/media/ownership";
import { recentImports } from "@/lib/media/ownershipImport";
import { prisma } from "@/lib/db";
import MediaLayout from "@/app/(app)/media/layout";
import MediaPage from "@/app/(app)/media/page";
import MediaWelcomePage from "@/app/(app)/media/welcome/page";
import MediaTypeLayout from "@/app/(app)/media/[type]/layout";
import MediaTypePage from "@/app/(app)/media/[type]/page";
import MediaCatalogPage from "@/app/(app)/media/[type]/catalog/page";
import MediaBoardPage from "@/app/(app)/media/[type]/rank/page";
import MediaSortPage from "@/app/(app)/media/[type]/rank/sort/page";
import MediaComparePage from "@/app/(app)/media/[type]/rank/compare/page";
import MediaRankingListPage from "@/app/(app)/media/[type]/rank/list/page";
import { rankingVersion, tierCounts } from "@/lib/media/ranking";
import { rankedItems, triageQueue } from "@/lib/media/rankingViews";
import MediaListsPage from "@/app/(app)/media/[type]/lists/page";
import MediaImportExportPage from "@/app/(app)/media/[type]/import-export/page";

const movies = () => Promise.resolve({ type: "movies" });

beforeEach(() => vi.clearAllMocks());

describe("Media pages", () => {
  it("are all behind the opt-in", async () => {
    render(await MediaLayout({ children: <p>inside</p> }));
    expect(pageMediaMember).toHaveBeenCalled();
    expect(screen.getByText("inside")).toBeInTheDocument();
    vi.mocked(pageMediaMember).mockRejectedValueOnce(new Error("REDIRECT:/account#media"));
    await expect(MediaLayout({ children: null })).rejects.toThrow("REDIRECT:/account#media");
  });

  it("/media opens the first category, and a category opens on its catalog", async () => {
    expect(() => MediaPage()).toThrow("REDIRECT:/media/movies");
    await expect(MediaTypePage({ params: movies() })).rejects.toThrow("REDIRECT:/media/movies/catalog");
  });

  it("the welcome says what Media does and starts ranking movies", () => {
    render(<MediaWelcomePage />);
    expect(screen.getByRole("heading", { name: "Welcome to Media" })).toBeInTheDocument();
    expect(screen.getByText(/drag them into order on your ranking board/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start ranking movies" })).toHaveAttribute("href", "/media/movies/rank/sort");
  });

  it("a category's layout shows its sections and the sources' credit; an unknown category is a 404", async () => {
    render(await MediaTypeLayout({ children: <p>body</p>, params: movies() }));
    expect(screen.getByRole("link", { name: "Catalog" })).toHaveAttribute("href", "/media/movies/catalog");
    expect(screen.getByText("body")).toBeInTheDocument();
    expect(screen.getByText(/This product uses the TMDB API but is not endorsed or certified by TMDB/)).toBeInTheDocument();
    await expect(MediaTypeLayout({ children: null, params: Promise.resolve({ type: "tv" }) })).rejects.toThrow("NOT_FOUND");
  });

  const row = { id: "m1", title: "Heat", year: 1995, posterPath: null, runtimeMin: null, genres: [], tmdbId: 949, imdbId: "tt0113277", catalogRank: 1, referenceScore: 88, rtCriticScore: 88, metascore: null, imdbRating: null };

  it("the catalog shows one page of the category's catalog, filtered and sorted from the address, with the household's ownership", async () => {
    vi.mocked(prisma.mediaItem.count).mockResolvedValueOnce(5).mockResolvedValueOnce(3000);
    vi.mocked(prisma.mediaItem.findMany).mockResolvedValue([row] as any);
    vi.mocked(householdOwnership).mockResolvedValueOnce(new Map([["m1", { ownedOn: ["DISC"] } as any]]));
    render(await MediaCatalogPage({ params: movies(), searchParams: Promise.resolve({ q: "heat", sort: "score", page: "2" }) }));
    const where = { type: "MOVIE", retiredAt: null, title: { contains: "heat", mode: "insensitive" } };
    expect(vi.mocked(prisma.mediaItem.count).mock.calls.map((c) => c[0]!.where)).toEqual([where, { type: "MOVIE", retiredAt: null }]);
    expect(vi.mocked(prisma.mediaItem.findMany).mock.calls[0][0]).toMatchObject({ where, skip: 48, take: 48 });
    expect(seen.catalog).toMatchObject({ type: "MOVIE", slug: "movies", total: 5, catalogSize: 3000, items: [row] });
    expect(seen.catalog.query).toMatchObject({ q: "heat", sort: "score", page: 2 });
    expect(householdOwnership).toHaveBeenCalledWith("h1", ["m1"]);
    expect(seen.catalog.ownership).toEqual({ m1: { ownedOn: ["DISC"] } });
    await expect(MediaCatalogPage({ params: Promise.resolve({ type: "nope" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
  });

  it("sorting by my rank pages through the person's ranking, filtered the same way", async () => {
    vi.mocked(prisma.mediaRankingEntry.count).mockResolvedValue(70);
    vi.mocked(prisma.mediaRankingEntry.findMany).mockResolvedValue([{ item: row }] as any);
    vi.mocked(prisma.mediaItem.count).mockResolvedValue(3000);
    render(await MediaCatalogPage({ params: movies(), searchParams: Promise.resolve({ sort: "mine", page: "2" }) }));
    const where = { ranking: { userId: "u1", mediaType: "MOVIE" }, tier: { in: ["LOVE", "LIKE", "OKAY"] }, item: { type: "MOVIE", retiredAt: null } };
    expect(prisma.mediaRankingEntry.count).toHaveBeenCalledWith({ where });
    expect(vi.mocked(prisma.mediaRankingEntry.findMany).mock.calls[0][0]).toMatchObject({ where, orderBy: [{ position: "asc" }, { createdAt: "asc" }], skip: 48, take: 48 });
    expect(prisma.mediaItem.findMany).not.toHaveBeenCalled();
    expect(seen.catalog).toMatchObject({ total: 70, catalogSize: 3000, items: [row] });
  });

  it("Import/Export shows the household's recent imports", async () => {
    render(await MediaImportExportPage({ params: movies() }));
    expect(recentImports).toHaveBeenCalledWith("h1", expect.objectContaining({ type: "MOVIE" }));
    expect(seen.importExport).toEqual({ type: "MOVIE", slug: "movies", history: [{ id: "i1" }] });
    await expect(MediaImportExportPage({ params: Promise.resolve({ type: "nope" }) })).rejects.toThrow("NOT_FOUND");
  });

  it("Sort new opens triage on the person's not-sorted movies, or the tier in the address", async () => {
    render(await MediaSortPage({ params: movies(), searchParams: Promise.resolve({}) }));
    expect(tierCounts).toHaveBeenCalledWith("u1", expect.objectContaining({ type: "MOVIE" }));
    expect(triageQueue).toHaveBeenCalledWith("u1", "h1", expect.objectContaining({ type: "MOVIE" }), "NEW");
    expect(seen.triage).toMatchObject({ type: "MOVIE", slug: "movies", filter: "NEW", counts: { LOVE: 1, UNSORTED: 9 }, initialQueue: [] });
    expect(screen.getByRole("link", { name: "Sort new" })).toBeInTheDocument();
    render(await MediaSortPage({ params: movies(), searchParams: Promise.resolve({ filter: "NOT_FOR_ME" }) }));
    expect(seen.triage.filter).toBe("NOT_FOR_ME");
    await expect(MediaSortPage({ params: Promise.resolve({ type: "nope" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
  });

  it("Fine-tune and the board get the person's ranking, with only what their cards and rows need; the old address goes to the board", async () => {
    const ranked = { id: "m1", entryId: "e1", title: "Heat", year: 1995, posterPath: "/h.jpg", runtimeMin: 170, genres: ["Crime"], tmdbId: 949, imdbId: "tt0113277", catalogRank: 1, referenceScore: 88, rtCriticScore: 88, metascore: 76, imdbRating: 8.3, tier: "LOVE", rank: 1, rating: 1524, comparisonCount: 2, owned: { ownedOn: ["DISC"], bestFormat: "DVD" } };
    vi.mocked(rankedItems).mockResolvedValue([ranked] as any);
    render(await MediaComparePage({ params: movies() }));
    expect(rankedItems).toHaveBeenCalledWith("u1", "h1", expect.objectContaining({ type: "MOVIE" }));
    expect(seen.compare).toEqual({
      type: "MOVIE",
      slug: "movies",
      items: [{ id: "m1", text: "Heat", detail: null, rating: 1524, comparisonCount: 2, rank: 1, year: 1995, posterPath: "/h.jpg", rtCriticScore: 88, metascore: 76, imdbRating: 8.3, owned: { ownedOn: ["DISC"], bestFormat: "DVD" } }],
    });
    render(await MediaBoardPage({ params: movies() }));
    expect(rankingVersion).toHaveBeenCalledWith("u1", expect.objectContaining({ type: "MOVIE" }));
    expect(seen.board).toEqual({
      type: "MOVIE",
      slug: "movies",
      version: 6,
      items: [{ id: "e1", itemId: "m1", title: "Heat", year: 1995, posterPath: "/h.jpg", tier: "LOVE", rtCriticScore: 88, metascore: 76, imdbRating: 8.3, owned: { ownedOn: ["DISC"], bestFormat: "DVD" } }],
    });
    await expect(MediaRankingListPage({ params: movies() })).rejects.toThrow("REDIRECT:/media/movies/rank");
  });

  it("My lists shows the media lists of the category the person can see, with whose and who sees them", async () => {
    const list = (over: object) => ({
      id: "l1", name: "Movie night", householdId: "h1", kind: "MEDIA", ownerUserId: "u1", sharedWithHousehold: false, publicToken: null, mediaOrder: "RANKING",
      shares: [], owner: { firstName: "Sam", lastName: "Smith" }, _count: { items: 3 }, ...over,
    });
    vi.mocked(prisma.list.findMany).mockResolvedValue([
      list({}),
      list({ id: "l2", name: "Theirs", householdId: "h2", ownerUserId: "u9", owner: { firstName: "Pat", lastName: "Ray" }, mediaOrder: null, shares: [{ userId: "u1", canEdit: false }] }),
      list({ id: "l3", name: "Orphan", ownerUserId: null, owner: null, sharedWithHousehold: true, publicToken: "t" }),
    ] as any);
    render(await MediaListsPage({ params: movies() }));
    expect(vi.mocked(prisma.list.findMany).mock.calls[0][0]!.where).toMatchObject({ kind: "MEDIA", mediaType: "MOVIE", archivedAt: null });
    expect(seen.myLists).toEqual({
      type: "MOVIE",
      slug: "movies",
      lists: [
        { id: "l1", name: "Movie night", count: 3, order: "RANKING", visibility: "PERSONAL", owner: null, canEdit: true },
        { id: "l2", name: "Theirs", count: 3, order: "LIST", visibility: "SHARED", owner: "Pat Ray", canEdit: false },
        { id: "l3", name: "Orphan", count: 3, order: "RANKING", visibility: "PUBLIC", owner: null, canEdit: true },
      ],
    });
    await expect(MediaListsPage({ params: Promise.resolve({ type: "nope" }) })).rejects.toThrow("NOT_FOUND");
  });
});
