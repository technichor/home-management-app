import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth", () => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/today", () => ({ pageTodayOrUtc: vi.fn(async () => "2026-11-25") }));
vi.mock("@/lib/media/access", () => ({ mediaEnabledFor: vi.fn(async () => true) }));
vi.mock("@/lib/media/rankingViews", () => ({ rankedItems: vi.fn() }));

import { getSessionUser } from "@/lib/auth";
import { mediaEnabledFor } from "@/lib/media/access";
import { rankedItems } from "@/lib/media/rankingViews";
import { GET } from "@/app/(app)/media/[type]/rank/export/route";

const me = { id: "u1", householdId: "h1", household: { id: "h1", deletedAt: null } };
const ranked = (n: number, over: object = {}) => ({ id: `m${n}`, title: `Movie ${n}`, year: 2000 + n, tmdbId: n, imdbId: `tt${n}`, tier: "LIKE", rank: n, rating: 1500, comparisonCount: n, rtCriticScore: null, owned: null, ...over });
const get = (query = "", type = "movies") => GET(new Request(`http://localhost/media/${type}/rank/export${query}`), { params: Promise.resolve({ type }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSessionUser).mockResolvedValue(me as any);
  vi.mocked(mediaEnabledFor).mockResolvedValue(true);
  vi.mocked(rankedItems).mockResolvedValue([ranked(1, { tier: "LOVE", rating: 1612.44, rtCriticScore: 88, owned: { ownedOn: ["DISC"], bestFormat: "UHD_BLURAY" } }), ranked(2), ranked(3)] as any);
});

describe("GET /media/[type]/rank/export", () => {
  it("downloads the person's own ranking in rank order, with the household's ownership", async () => {
    const res = await get();
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="domata-movies-ranking-2026-11-25.csv"');
    expect((await res.text()).split("\r\n")).toEqual([
      "rank,tmdb_id,imdb_id,title,year,tier,rating,comparisons,household_status,owned_on,best_format,rt_critic_score",
      "1,1,tt1,Movie 1,2001,LOVE,1612.4,1,OWNED,DISC,UHD_BLURAY,88",
      "2,2,tt2,Movie 2,2002,LIKE,1500.0,2,NOT_OWNED,,,",
      "3,3,tt3,Movie 3,2003,LIKE,1500.0,3,NOT_OWNED,,,",
    ]);
    expect(rankedItems).toHaveBeenCalledWith("u1", "h1", expect.objectContaining({ type: "MOVIE" }));
  });

  it("exports only the top N when asked, and ignores a nonsense N", async () => {
    const res = await get("?top=2");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="domata-movies-top-2-2026-11-25.csv"');
    expect((await res.text()).split("\r\n")).toHaveLength(3);
    expect((await (await get("?top=-1")).text()).split("\r\n")).toHaveLength(4);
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
    expect(rankedItems).not.toHaveBeenCalled();
  });
});
