import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth", () => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/today", () => ({ pageTodayOrUtc: vi.fn(async () => "2026-11-25") }));
vi.mock("@/lib/media/access", () => ({ mediaEnabledFor: vi.fn(async () => true) }));
vi.mock("@/lib/db", () => ({ prisma: { mediaOwnership: { findMany: vi.fn() } } }));

import { getSessionUser } from "@/lib/auth";
import { mediaEnabledFor } from "@/lib/media/access";
import { prisma } from "@/lib/db";
import { GET } from "@/app/(app)/media/[type]/import-export/ownership/route";

const me = { id: "u1", householdId: "h1", household: { id: "h1", deletedAt: null } };
const get = (type = "movies") => GET(new Request(`http://localhost/media/${type}/import-export/ownership`), { params: Promise.resolve({ type }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSessionUser).mockResolvedValue(me as any);
  vi.mocked(mediaEnabledFor).mockResolvedValue(true);
  vi.mocked(prisma.mediaOwnership.findMany).mockResolvedValue([
    { ownedOn: ["DISC", "MOVIES_ANYWHERE"], bestFormat: "UHD_BLURAY", item: { tmdbId: 949, imdbId: "tt0113277", title: "Heat", year: 1995 } },
    { ownedOn: ["APPLE_TV"], bestFormat: "DIGITAL", item: { tmdbId: null, imdbId: "tt1", title: "Odd", year: null } },
  ] as any);
});

describe("GET /media/[type]/import-export/ownership", () => {
  it("downloads every movie the household owns, as format 2", async () => {
    const res = await get();
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="domata-movies-ownership-2026-11-25.csv"');
    expect((await res.text()).split("\r\n")).toEqual([
      "media_type,tmdb_id,imdb_id,title,year,status,owned_on,best_format",
      "MOVIE,949,tt0113277,Heat,1995,OWNED,DISC;MOVIES_ANYWHERE,UHD_BLURAY",
      "MOVIE,,tt1,Odd,,OWNED,APPLE_TV,DIGITAL",
    ]);
    expect(vi.mocked(prisma.mediaOwnership.findMany).mock.calls[0][0]!.where).toEqual({ householdId: "h1", status: "OWNED", item: { type: "MOVIE" } });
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
    expect((await get("tv")).status).toBe(404);
    expect(prisma.mediaOwnership.findMany).not.toHaveBeenCalled();
  });
});
