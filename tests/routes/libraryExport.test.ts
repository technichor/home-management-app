import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth", () => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/today", () => ({ pageTodayOrUtc: vi.fn(async () => "2026-12-23") }));
vi.mock("@/lib/media/access", () => ({ mediaEnabledFor: vi.fn(async () => true) }));
vi.mock("@/lib/media/libraryExport", () => ({ libraryRows: vi.fn(async () => []) }));

import { getSessionUser } from "@/lib/auth";
import { mediaEnabledFor } from "@/lib/media/access";
import { libraryRows } from "@/lib/media/libraryExport";
import { LIBRARY_COLUMNS } from "@/lib/media/csv";
import { GET } from "@/app/(app)/media/[type]/export/route";

const me = { id: "u1", householdId: "h1", household: { id: "h1", deletedAt: null } };
const get = (search = "", type = "movies") => GET(new Request(`http://localhost/media/${type}/export${search}`), { params: Promise.resolve({ type }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSessionUser).mockResolvedValue(me as any);
  vi.mocked(mediaEnabledFor).mockResolvedValue(true);
});

describe("GET /media/[type]/export", () => {
  it("downloads the view asked for, with the address's search, filters and sort, as format 3", async () => {
    const res = await get("?view=collection&q=heat&owned=yes&sort=title&page=4");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="domata-movies-collection-2026-12-23.csv"');
    expect(await res.text()).toBe(LIBRARY_COLUMNS.join(","));
    const [def, view, query, who] = vi.mocked(libraryRows).mock.calls[0];
    expect([def.type, view, who]).toEqual(["MOVIE", "collection", { userId: "u1", householdId: "h1" }]);
    expect(query).toMatchObject({ q: "heat", owned: "yes", sort: "title" });
  });

  it("is my favorites when no view (or an unknown one) is asked for", async () => {
    expect((await get()).headers.get("Content-Disposition")).toContain("domata-movies-favorites-");
    await get("?view=nope");
    expect(vi.mocked(libraryRows).mock.calls.map((c) => c[1])).toEqual(["favorites", "favorites"]);
  });

  it("is refused without a household or without Media, and not found for an unknown category", async () => {
    vi.mocked(getSessionUser).mockResolvedValueOnce(null);
    expect((await get()).status).toBe(401);
    vi.mocked(getSessionUser).mockResolvedValueOnce({ ...me, householdId: null } as any);
    expect((await get()).status).toBe(401);
    vi.mocked(getSessionUser).mockResolvedValueOnce({ ...me, household: null } as any);
    expect((await get()).status).toBe(401);
    vi.mocked(getSessionUser).mockResolvedValueOnce({ ...me, household: { deletedAt: new Date() } } as any);
    expect((await get()).status).toBe(401);
    vi.mocked(mediaEnabledFor).mockResolvedValueOnce(false);
    expect((await get()).status).toBe(401);
    expect((await get("", "tv")).status).toBe(404);
    expect(libraryRows).not.toHaveBeenCalled();
  });
});
