import { describe, it, expect } from "vitest";
import {
  banded,
  changeTierSlot,
  currentSlot,
  dropSlot,
  endSlot,
  isBanded,
  moveBlock,
  rankSlot,
  restoreEntries,
  slots,
  stepSlot,
  tierEdgeSlot,
  tierRange,
  without,
  type BoardEntry,
} from "@/lib/media/board";

// A ranking of 2 Love it (a, b), 3 Like it (c, d, e) and 2 It's fine (f, g).
const ORDER: BoardEntry[] = [
  { id: "a", tier: "LOVE" },
  { id: "b", tier: "LOVE" },
  { id: "c", tier: "LIKE" },
  { id: "d", tier: "LIKE" },
  { id: "e", tier: "LIKE" },
  { id: "f", tier: "OKAY" },
  { id: "g", tier: "OKAY" },
];
const ids = (order: BoardEntry[] | null) => order?.map((e) => e.id).join("");
const tiers = (order: BoardEntry[] | null) => order?.map((e) => e.tier[1]).join("");

/** Positions are always 0..n-1 (unique, no gaps) and every tier is one band. */
function sound(order: BoardEntry[] | null, size = ORDER.length) {
  expect(order).not.toBeNull();
  expect(order).toHaveLength(size);
  expect(new Set(ids(order)).size).toBe(size);
  expect(isBanded(order as BoardEntry[])).toBe(true);
}

describe("bands", () => {
  it("banded puts tiers in order, keeping each tier's order; isBanded tells", () => {
    const mixed: BoardEntry[] = [
      { id: "x", tier: "LIKE" },
      { id: "y", tier: "LOVE" },
      { id: "z", tier: "OKAY" },
      { id: "w", tier: "LOVE" },
    ];
    expect(isBanded(mixed)).toBe(false);
    expect(ids(banded(mixed))).toBe("ywxz");
    expect(isBanded(banded(mixed))).toBe(true);
    expect(isBanded([])).toBe(true);
  });

  it("tierRange and slots: each tier from its top to just after its bottom, an empty tier included", () => {
    expect(tierRange(ORDER, "LOVE")).toEqual({ start: 0, end: 2 });
    expect(tierRange(ORDER, "LIKE")).toEqual({ start: 2, end: 5 });
    expect(tierRange(ORDER, "OKAY")).toEqual({ start: 5, end: 7 });
    expect(slots(ORDER)).toHaveLength(ORDER.length + 3);
    const noLike = ORDER.filter((e) => e.tier !== "LIKE");
    expect(slots(noLike).filter((s) => s.tier === "LIKE")).toEqual([{ index: 2, tier: "LIKE" }]);
  });
});

describe("moveBlock", () => {
  it("moves one up, down, to the top and to the end", () => {
    expect(ids(moveBlock(ORDER, ["d"], 2, "LIKE"))).toBe("abdcefg");
    expect(ids(moveBlock(ORDER, ["c"], 3, "LIKE"))).toBe("abdcefg");
    expect(ids(moveBlock(ORDER, ["g"], 0, "LOVE"))).toBe("gabcdef");
    expect(ids(moveBlock(ORDER, ["a"], 6, "OKAY"))).toBe("bcdefga");
    for (const r of [moveBlock(ORDER, ["d"], 2, "LIKE"), moveBlock(ORDER, ["g"], 0, "LOVE"), moveBlock(ORDER, ["a"], 6, "OKAY")]) sound(r);
  });

  it("across tiers: the moved entries take the tier of the band they land in", () => {
    const up = moveBlock(ORDER, ["e"], 2, "LOVE");
    expect(ids(up)).toBe("abecdfg");
    expect(tiers(up)).toBe("OOOIIKK");
    sound(up);
    const down = moveBlock(ORDER, ["a"], 4, "LIKE");
    expect(ids(down)).toBe("bcdeafg");
    expect(tiers(down)).toBe("OIIIIKK");
  });

  it("a picked block keeps its own order, wherever it was", () => {
    const moved = moveBlock(ORDER, ["f", "b", "d"], 0, "LOVE");
    expect(ids(moved)).toBe("bdfaceg");
    expect(tiers(moved)).toBe("OOOOIIK");
    sound(moved);
  });

  it("refuses a slot outside the tier, unknown or repeated ids, nothing picked, and a non-whole index", () => {
    expect(moveBlock(ORDER, ["c"], 0, "OKAY")).toBeNull();
    expect(moveBlock(ORDER, ["c"], 7, "LOVE")).toBeNull();
    expect(moveBlock(ORDER, ["zz"], 0, "LOVE")).toBeNull();
    expect(moveBlock(ORDER, ["c", "c"], 0, "LOVE")).toBeNull();
    expect(moveBlock(ORDER, [], 0, "LOVE")).toBeNull();
    expect(moveBlock(ORDER, ["c"], 1.5, "LOVE")).toBeNull();
  });
});

describe("restoreEntries (Undo)", () => {
  it("puts a moved block back exactly, tiers included", () => {
    const moved = moveBlock(ORDER, ["f", "b", "d"], 0, "LOVE") as BoardEntry[];
    const back = ["f", "b", "d"].map((id) => ({ entry: ORDER.find((e) => e.id === id) as BoardEntry, position: ORDER.findIndex((e) => e.id === id) }));
    expect(restoreEntries(moved, back)).toEqual(ORDER);
  });
  it("brings back an entry taken off the board", () => {
    expect(restoreEntries(without(ORDER, ["c"]), [{ entry: ORDER[2], position: 2 }])).toEqual(ORDER);
  });
  it("refuses a result out of bands, or a position past the end", () => {
    expect(restoreEntries(ORDER, [{ entry: { id: "a", tier: "OKAY" }, position: 0 }])).toBeNull();
    expect(restoreEntries(ORDER, [{ entry: ORDER[0], position: 9 }])).toBeNull();
    expect(restoreEntries(ORDER, [{ entry: ORDER[0], position: -1 }])).toBeNull();
  });
});

describe("where each move goes", () => {
  it("currentSlot is where the block's first entry is, among the rest", () => {
    expect(currentSlot(ORDER, ["d"])).toEqual({ index: 3, tier: "LIKE" });
    expect(currentSlot(ORDER, ["f", "b"])).toEqual({ index: 1, tier: "LOVE" });
  });

  it("stepSlot: one or ten places, crossing into a tier counts as a step, and stops at the ends", () => {
    // c is the top of Like it: one up is the bottom of Love it (same index, other tier), two up passes b.
    expect(stepSlot(ORDER, ["c"], -1)).toEqual({ index: 2, tier: "LOVE" });
    expect(stepSlot(ORDER, ["c"], -2)).toEqual({ index: 1, tier: "LOVE" });
    expect(stepSlot(ORDER, ["c"], 1)).toEqual({ index: 3, tier: "LIKE" });
    expect(stepSlot(ORDER, ["c"], -10)).toEqual({ index: 0, tier: "LOVE" });
    expect(stepSlot(ORDER, ["c"], 10)).toEqual({ index: 6, tier: "OKAY" });
  });

  it("endSlot: Home and End", () => {
    expect(endSlot(ORDER, ["d"], "top")).toEqual({ index: 0, tier: "LOVE" });
    expect(endSlot(ORDER, ["d"], "bottom")).toEqual({ index: 6, tier: "OKAY" });
  });

  it("tierEdgeSlot: the top or bottom of a tier", () => {
    expect(tierEdgeSlot(ORDER, ["e"], "LIKE", "top")).toEqual({ index: 2, tier: "LIKE" });
    expect(tierEdgeSlot(ORDER, ["c"], "LIKE", "bottom")).toEqual({ index: 4, tier: "LIKE" });
  });

  it("rankSlot: lands at that rank, keeping its tier where two meet, otherwise the nearest", () => {
    expect(ids(moveBlock(ORDER, ["e"], rankSlot(ORDER, ["e"], 1).index, rankSlot(ORDER, ["e"], 1).tier))).toBe("eabcdfg");
    // Where Love it ends and Like it starts (#3 without e, #2 without a), each stays in its own tier.
    expect(rankSlot(ORDER, ["e"], 3)).toEqual({ index: 2, tier: "LIKE" });
    expect(rankSlot(ORDER, ["a"], 2)).toEqual({ index: 1, tier: "LOVE" });
    // g (It's fine) at #3 joins Like it, the nearer of the two.
    expect(rankSlot(ORDER, ["g"], 3)).toEqual({ index: 2, tier: "LIKE" });
    expect(rankSlot(ORDER, ["a"], 99)).toEqual({ index: 6, tier: "OKAY" });
    expect(rankSlot(ORDER, ["g"], 0)).toEqual({ index: 0, tier: "LOVE" });
  });

  it("changeTierSlot: a higher tier's bottom, a lower tier's top, or where it is", () => {
    expect(changeTierSlot(ORDER, ["d"], "LOVE")).toEqual({ index: 2, tier: "LOVE" });
    expect(changeTierSlot(ORDER, ["d"], "OKAY")).toEqual({ index: 4, tier: "OKAY" });
    expect(changeTierSlot(ORDER, ["d"], "LIKE")).toEqual({ index: 3, tier: "LIKE" });
  });

  it("dropSlot on a row: after it moving down, before it moving up, in its tier; on itself, nothing", () => {
    expect(dropSlot(ORDER, ["a"], { kind: "row", id: "d" }, true)).toEqual({ index: 3, tier: "LIKE" });
    expect(dropSlot(ORDER, ["g"], { kind: "row", id: "b" }, false)).toEqual({ index: 1, tier: "LOVE" });
    expect(dropSlot(ORDER, ["a", "b"], { kind: "row", id: "b" }, true)).toBeNull();
  });

  it("dropSlot on a header: moving down, the top of its tier; moving up onto an open one, the bottom of the tier above", () => {
    expect(dropSlot(ORDER, ["a"], { kind: "header", tier: "LIKE", collapsed: false }, true)).toEqual({ index: 1, tier: "LIKE" });
    expect(dropSlot(ORDER, ["g"], { kind: "header", tier: "LIKE", collapsed: false }, false)).toEqual({ index: 2, tier: "LOVE" });
    expect(dropSlot(ORDER, ["g"], { kind: "header", tier: "LOVE", collapsed: false }, false)).toEqual({ index: 0, tier: "LOVE" });
  });

  it("dropSlot on a collapsed header is always the top of that tier", () => {
    expect(dropSlot(ORDER, ["g"], { kind: "header", tier: "LIKE", collapsed: true }, false)).toEqual({ index: 2, tier: "LIKE" });
  });

  it("keyboard, Move to # and drag reach the same order for the same move", () => {
    // e to just above c (#3, top of Like it): drag onto c moving up; Move to #3; two steps up.
    const byDrag = dropSlot(ORDER, ["e"], { kind: "row", id: "c" }, false)!;
    const byRank = rankSlot(ORDER, ["e"], 3);
    const byKeys = stepSlot(ORDER, ["e"], -2);
    const results = [byDrag, byRank, byKeys].map((s) => ids(moveBlock(ORDER, ["e"], s.index, s.tier)));
    expect(results).toEqual(["abecdfg", "abecdfg", "abecdfg"]);
  });
});
