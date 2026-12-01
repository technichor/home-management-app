import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/media/access", () => ({ requireMediaMember: vi.fn() }));
vi.mock("@/lib/media/ranking", () => ({ triageItem: vi.fn(), recordComparison: vi.fn(), moveRankingEntries: vi.fn(), restoreRankingEntries: vi.fn(), rebuildFromTiers: vi.fn() }));
vi.mock("@/lib/media/rankingViews", async (orig) => ({ ...(await orig<typeof import("@/lib/media/rankingViews")>()), triageQueue: vi.fn() }));

import { revalidatePath } from "next/cache";
import { requireMediaMember } from "@/lib/media/access";
import * as ranking from "@/lib/media/ranking";
import { triageQueue } from "@/lib/media/rankingViews";
import { UserError } from "@/lib/actionResult";
import { compareAction, moveRankingEntriesAction, rebuildRankingAction, restoreRankingEntriesAction, triageAction, triageQueueAction } from "@/app/(app)/media/actions";

const movies = expect.objectContaining({ type: "MOVIE" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireMediaMember).mockResolvedValue({ id: "u1", householdId: "h1" } as any);
});

describe("media ranking actions", () => {
  it.each([
    ["triageAction", () => triageAction("movies", "m1", "LOVE")],
    ["triageQueueAction", () => triageQueueAction("movies", "NEW", [])],
    ["compareAction", () => compareAction("movies", "a", "b", "A")],
    ["moveRankingEntriesAction", () => moveRankingEntriesAction("movies", ["e1"], 0, "LOVE", 1)],
    ["restoreRankingEntriesAction", () => restoreRankingEntriesAction("movies", [{ entryId: "e1", position: 0, tier: "LOVE" }], 1)],
    ["rebuildRankingAction", () => rebuildRankingAction("movies")],
  ])("%s refuses someone without Media, changing nothing", async (_name, call) => {
    vi.mocked(requireMediaMember).mockRejectedValue(new Error("Media is turned off for you"));
    await expect(call()).rejects.toThrow("Media is turned off for you");
    for (const fn of Object.values(ranking)) if (typeof fn === "function" && "mock" in fn) expect(fn).not.toHaveBeenCalled();
  });

  it("triages for the signed-in person only, and refreshes Media", async () => {
    vi.mocked(ranking.triageItem).mockResolvedValue({ previous: null });
    expect(await triageAction("movies", "m1", "LOVE")).toEqual({ ok: true, previous: null });
    expect(ranking.triageItem).toHaveBeenCalledWith("u1", movies, "m1", "LOVE");
    expect(revalidatePath).toHaveBeenCalledWith("/media/movies", "layout");
  });

  it("fetches more of the queue, leaving out what's on screen (and nothing that isn't an id)", async () => {
    vi.mocked(triageQueue).mockResolvedValue([{ id: "m9" }] as any);
    expect(await triageQueueAction("movies", "LIKE", ["a", 5 as never, "b"])).toEqual({ ok: true, items: [{ id: "m9" }] });
    expect(triageQueue).toHaveBeenCalledWith("u1", "h1", movies, "LIKE", ["a", "b"]);
    await triageQueueAction("movies", "bogus", "nope" as never);
    expect(triageQueue).toHaveBeenLastCalledWith("u1", "h1", movies, "NEW", []);
  });

  it("records a comparison, moves, undoes and rebuilds, each in the signed-in person's own ranking", async () => {
    vi.mocked(ranking.recordComparison).mockResolvedValue({ a: 1516, b: 1484 });
    expect(await compareAction("movies", "a", "b", "A")).toEqual({ ok: true, a: 1516, b: 1484 });
    expect(ranking.recordComparison).toHaveBeenCalledWith("u1", movies, "a", "b", "A");
    vi.mocked(ranking.moveRankingEntries).mockResolvedValue({ version: 8 });
    expect(await moveRankingEntriesAction("movies", ["e2", "e1"], 3, "LIKE", 7)).toEqual({ ok: true, version: 8 });
    expect(ranking.moveRankingEntries).toHaveBeenCalledWith("u1", movies, ["e2", "e1"], 3, "LIKE", 7);
    vi.mocked(ranking.restoreRankingEntries).mockResolvedValue({ version: 9 });
    expect(await restoreRankingEntriesAction("movies", [{ entryId: "e1", position: 0, tier: "LOVE" }], 8)).toEqual({ ok: true, version: 9 });
    expect(ranking.restoreRankingEntries).toHaveBeenCalledWith("u1", movies, [{ entryId: "e1", position: 0, tier: "LOVE" }], 8);
    // The board has shown the move already: no page refresh.
    expect(revalidatePath).toHaveBeenCalledTimes(1);
    expect(await rebuildRankingAction("movies")).toEqual({ ok: true });
    expect(ranking.rebuildFromTiers).toHaveBeenCalledWith("u1", movies);
  });

  it("says why it couldn't, and refuses an unknown category", async () => {
    vi.mocked(ranking.moveRankingEntries).mockRejectedValue(new UserError("Your ranking changed in another window. Reload and try again."));
    expect(await moveRankingEntriesAction("movies", ["e1"], 0, "LOVE", 1)).toEqual({ ok: false, error: "Your ranking changed in another window. Reload and try again." });
    expect(await triageAction("tv", "m1", "LOVE")).toEqual({ ok: false, error: "There's no such category" });
  });
});
