import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { newOwner, newSession, seedCatalogMovies, seedRanking, test, turnOnMedia } from "./helpers";

// Six movies of this test's own, first in the triage queue (most-voted order), with known critic scores.
const MOVIES = [
  { tmdbId: 900001, title: "Rank Alpha", year: 1991, score: 70, rank: -1006 },
  { tmdbId: 900002, title: "Rank Bravo", year: 1992, score: 90, rank: -1005 },
  { tmdbId: 900003, title: "Rank Charlie", year: 1993, score: 80, rank: -1004 },
  { tmdbId: 900004, title: "Rank Delta", year: 1994, score: 60, rank: -1003 },
  { tmdbId: 900005, title: "Rank Echo", year: 1995, score: 95, rank: -1002 },
  { tmdbId: 900006, title: "Rank Foxtrot", year: 1996, score: 50, rank: -1001 },
];

const showing = (page: Page) => page.locator(".media-triage-title");
const boardTitles = (page: Page) => page.locator(".media-board .media-ranking-title").evaluateAll((els) => els.map((e) => e.firstChild?.textContent));
const header = (page: Page, tier: string) => page.locator(".media-board-toggle", { hasText: tier });

/** Drag a row by its handle onto another row (mouse, in small steps, as a person would). */
async function dragOnto(page: Page, title: string, ontoTitle: string) {
  const from = await page.getByRole("button", { name: `Drag ${title}` }).boundingBox();
  const to = await page.getByRole("option", { name: new RegExp(`${ontoTitle}$`) }).boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(from!.x + 5, from!.y - 10, { steps: 5 });
  await page.mouse.move(to!.x + 20, to!.y + 4, { steps: 20 });
  await page.mouse.up();
}

test("ranking movies: five-way triage, the board (drag, keys, Undo), Fine-tune, a stale window, export; rankings are private", async ({ page, browser }) => {
  await seedCatalogMovies(MOVIES);
  await newOwner(page, "rankone", "The Rankers");
  await turnOnMedia(page);
  await page.getByRole("link", { name: "Start ranking movies" }).click();
  await expect(page).toHaveURL(/\/media\/movies\/rank\/sort$/);

  // Triage, most voted first, by keyboard: Alpha and Bravo loved, Charlie liked, Delta fine, Echo not seen.
  for (const [title, key] of [["Rank Alpha", "1"], ["Rank Bravo", "1"], ["Rank Charlie", "2"], ["Rank Delta", "3"], ["Rank Echo", "0"]]) {
    await expect(showing(page)).toHaveText(new RegExp(`^${title}`));
    await page.keyboard.press(key);
  }
  // Undo takes Echo back; this time it's fine. Foxtrot: not for me.
  await expect(showing(page)).toHaveText(/^Rank Foxtrot/);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(showing(page)).toHaveText(/^Rank Echo/);
  await page.getByRole("button", { name: /^It's fine/ }).click();
  await expect(showing(page)).toHaveText(/^Rank Foxtrot/);
  await page.keyboard.press("4");
  await expect(page.getByText(/^Love it \(2\)/)).toBeVisible();
  await expect(page.getByText(/^It's fine \(2\)/)).toBeVisible();
  await expect(page.getByText(/^Not for me \(1\)/)).toBeVisible();

  // The board: tiers as sections, each new movie at the bottom of its tier (in the order they were sorted); Not for me isn't on it.
  await page.getByRole("link", { name: "My ranking", exact: true }).click();
  await expect(page).toHaveURL(/\/media\/movies\/rank$/);
  await expect.poll(() => boardTitles(page)).toEqual(["Rank Alpha", "Rank Bravo", "Rank Charlie", "Rank Delta", "Rank Echo"]);
  await expect(header(page, "Love it (2)")).toBeVisible();

  // Drag Delta (It's fine) onto the top row: it's first, and a Love it now. Saved: still there after a reload.
  await dragOnto(page, "Rank Delta", "Rank Alpha");
  await expect.poll(() => boardTitles(page)).toEqual(["Rank Delta", "Rank Alpha", "Rank Bravo", "Rank Charlie", "Rank Echo"]);
  await expect(page.getByText(/Moved Rank Delta to #1 \(Love it\)\./)).toBeVisible();
  await expect(async () => {
    await page.reload();
    expect(await boardTitles(page)).toEqual(["Rank Delta", "Rank Alpha", "Rank Bravo", "Rank Charlie", "Rank Echo"]);
  }).toPass();
  await expect(header(page, "Love it (3)")).toBeVisible();

  // Keys: pick Charlie, Home takes it to the top (a Love it); typing 5 then Enter, to the bottom (It's fine); Undo.
  await page.getByRole("option", { name: /Rank Charlie$/ }).click();
  await page.keyboard.press("Home");
  await expect.poll(() => boardTitles(page)).toEqual(["Rank Charlie", "Rank Delta", "Rank Alpha", "Rank Bravo", "Rank Echo"]);
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect.poll(() => boardTitles(page)).toEqual(["Rank Delta", "Rank Alpha", "Rank Bravo", "Rank Echo", "Rank Charlie"]);
  await expect(header(page, "It's fine (2)")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => boardTitles(page)).toEqual(["Rank Charlie", "Rank Delta", "Rank Alpha", "Rank Bravo", "Rank Echo"]);
  await expect(async () => {
    await page.reload();
    expect(await boardTitles(page)).toEqual(["Rank Charlie", "Rank Delta", "Rank Alpha", "Rank Bravo", "Rank Echo"]);
  }).toPass();

  // The row menu: Echo, Haven't seen it, leaves the board.
  await page.getByRole("button", { name: "Move Rank Echo" }).click();
  await page.getByRole("menuitem", { name: "Haven't seen it" }).click();
  await expect.poll(() => boardTitles(page)).toEqual(["Rank Charlie", "Rank Delta", "Rank Alpha", "Rank Bravo"]);

  // Fine-tune (pairwise, behind its button, Top 150 first): answers are saved, and never move a movie across tiers.
  await expect(async () => {
    await page.reload();
    expect(await boardTitles(page)).toHaveLength(4);
  }).toPass();
  await page.getByRole("button", { name: /Fine-tune/ }).click();
  await expect(page.getByRole("heading", { name: "Which do you like more?" })).toBeVisible();
  await expect(page.locator(".ant-segmented-item-selected")).toHaveText("Top 150");
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByText(new RegExp(`^${i + 1} comparisons? made`))).toBeVisible();
  }
  await page.getByRole("link", { name: "Done", exact: true }).click();
  await expect(header(page, "Love it (4)")).toBeVisible();
  await expect(header(page, "Like it (0)")).toBeVisible();

  // A second window with the board open goes stale once the first moves something: its move is refused and put back.
  const other = await page.context().newPage();
  await other.goto("/media/movies/rank");
  const before = await boardTitles(other);
  await page.getByRole("option", { name: new RegExp(`${before[3]}$`) }).click();
  await page.keyboard.press("Home");
  await expect(page.getByText(/^Moved /)).toBeVisible();
  await expect.poll(() => boardTitles(page)).toEqual([before[3], ...before.slice(0, 3)]);
  await expect(async () => {
    await page.reload();
    expect((await boardTitles(page))[0]).toBe(before[3]);
  }).toPass();
  await other.getByRole("option", { name: new RegExp(`${before[2]}$`) }).click();
  await other.keyboard.press("Home");
  await expect(other.getByText("Your ranking changed in another window. Reload and try again.")).toBeVisible();
  await expect.poll(() => boardTitles(other)).toEqual(before);
  await other.close();

  // Export: format 1, in rank order, ranked movies only.
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: /Export my ranking/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^domata-movies-ranking-\d{4}-\d{2}-\d{2}\.csv$/);
  const rows = readFileSync(await file.path(), "utf8").split("\r\n");
  expect(rows[0]).toBe("rank,tmdb_id,imdb_id,title,year,tier,rating,comparisons,household_status,owned_on,best_format,rt_critic_score");
  expect(rows).toHaveLength(5);
  expect(rows.slice(1).every((r) => /,LOVE,/.test(r))).toBe(true);

  // Someone else (in another household) starts with nothing ranked: rankings are private.
  const stranger = await newSession(browser);
  await newOwner(stranger.page, "ranktwo", "The Others");
  await turnOnMedia(stranger.page);
  await stranger.page.goto("/media/movies/rank");
  await expect(stranger.page.getByText(/Your ranking is empty/)).toBeVisible();
  await stranger.page.goto("/media/movies/rank/sort");
  await expect(showing(stranger.page)).toHaveText(/^Rank Alpha/);
});

// 500 movies of this test's own (late in the catalog, so other tests' triage never meets them).
const BIG = Array.from({ length: 500 }, (_, i) => ({ tmdbId: 996001 + i, title: `Big ${String(i + 1).padStart(3, "0")}`, year: 1950 + (i % 70), score: 50, rank: 60001 + i }));

test("a 500-movie ranking: any movie to any spot in under 5 seconds, by search and Move to #, and by dragging", async ({ page }) => {
  await seedCatalogMovies(BIG);
  const { email } = await newOwner(page, "rankbig", "The Big Rankers");
  await turnOnMedia(page);
  await seedRanking(
    email,
    BIG.map((m) => m.tmdbId),
    (i) => (i < 100 ? "LOVE" : i < 400 ? "LIKE" : "OKAY")
  );
  await page.goto("/media/movies/rank");
  await expect(header(page, "Love it (100)")).toBeVisible();
  // Compact rows: 20 or more in sight on a laptop screen.
  await page.setViewportSize({ width: 1366, height: 768 });
  const visible = await page.locator(".media-board [role=option]").evaluateAll((els) => {
    const box = document.querySelector(".media-board")!.getBoundingClientRect();
    return els.filter((e) => {
      const r = e.getBoundingClientRect();
      return r.top >= box.top && r.bottom <= box.bottom;
    }).length;
  });
  expect(visible).toBeGreaterThanOrEqual(20);

  // #480 to #3: find it, Move to # 3, saved.
  const started = Date.now();
  await page.getByRole("combobox", { name: "Find a movie" }).fill("Big 480");
  await page.getByTitle(`#480 Big 480 (${1950 + (479 % 70)})`).click();
  await page.getByRole("spinbutton", { name: "Move to rank" }).fill("3");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Moved Big 480 to #3 (Love it).")).toBeVisible();
  await expect(page.getByRole("option", { name: "#3 Big 480" })).toBeVisible();
  expect(Date.now() - started).toBeLessThan(5000);
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("option", { name: "#3 Big 480" })).toBeVisible({ timeout: 2000 });
  }).toPass();

  // A drag in sight: #10 (Big 009, after Big 480 went in above it) onto #2, landing there.
  const dragStarted = Date.now();
  await dragOnto(page, "Big 009", "Big 002");
  await expect(page.getByRole("option", { name: "#2 Big 009" })).toBeVisible();
  expect(Date.now() - dragStarted).toBeLessThan(5000);
});
