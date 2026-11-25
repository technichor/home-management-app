import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { newOwner, newSession, seedCatalogMovies, test, turnOnMedia } from "./helpers";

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
const rankingTitles = (page: Page) => page.locator(".media-ranking-title").evaluateAll((els) => els.map((e) => e.firstChild?.textContent));

test("ranking movies: triage with undo, the critic-score order, compare, drag, export; another person's ranking stays separate", async ({ page, browser }) => {
  await seedCatalogMovies(MOVIES);
  await newOwner(page, "rankone", "The Rankers");
  await turnOnMedia(page);
  await page.getByRole("link", { name: "Start ranking movies" }).click();

  // Triage, most voted first, by keyboard: Alpha and Bravo loved, Charlie liked, Delta fine, Echo not seen.
  for (const [title, key] of [["Rank Alpha", "1"], ["Rank Bravo", "1"], ["Rank Charlie", "2"], ["Rank Delta", "3"], ["Rank Echo", "0"]]) {
    await expect(showing(page)).toHaveText(new RegExp(`^${title}`));
    await page.keyboard.press(key);
  }
  // Undo takes Echo back; this time it's fine.
  await expect(showing(page)).toHaveText(/^Rank Foxtrot/);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(showing(page)).toHaveText(/^Rank Echo/);
  await page.getByRole("button", { name: /^It's fine/ }).click();
  await expect(showing(page)).toHaveText(/^Rank Foxtrot/);
  await expect(page.getByText(/^Love it \(2\)/)).toBeVisible();
  await expect(page.getByText(/^It's fine \(2\)/)).toBeVisible();

  // The order follows tiers, then critic scores within each.
  await page.getByRole("link", { name: "My ranking", exact: true }).click();
  await expect(page.locator(".media-ranking-title").first()).toBeVisible();
  expect(await rankingTitles(page)).toEqual(["Rank Bravo", "Rank Alpha", "Rank Charlie", "Rank Echo", "Rank Delta"]);

  // Compare: answer by keyboard; every answer is saved.
  await page.getByRole("link", { name: "Compare", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Which do you like more?" })).toBeVisible();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByText(new RegExp(`^${i + 1} comparisons? made`))).toBeVisible();
  }

  // Back in tier order, then drag the last one to the top with the keyboard.
  await page.getByRole("link", { name: "My ranking", exact: true }).click();
  await page.getByRole("button", { name: "Rebuild order from tiers" }).click();
  await page.locator(".ant-popover").getByRole("button", { name: "Rebuild" }).click();
  await expect(page.getByText("Your ranking is back in tier and critic-score order.")).toBeVisible();
  await expect.poll(() => rankingTitles(page)).toEqual(["Rank Bravo", "Rank Alpha", "Rank Charlie", "Rank Echo", "Rank Delta"]);
  const from = await page.getByRole("button", { name: "Drag Rank Delta" }).boundingBox();
  const to = await page.locator(".media-ranking-row").first().boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(from!.x + 5, from!.y - 10, { steps: 5 });
  await page.mouse.move(to!.x + 20, to!.y + 5, { steps: 20 });
  await page.mouse.up();
  await expect.poll(() => rankingTitles(page)).toEqual(["Rank Delta", "Rank Bravo", "Rank Alpha", "Rank Charlie", "Rank Echo"]);
  // Saved: it's still there after a reload (once the save, which runs after the drop, has reached the server).
  await expect(async () => {
    await page.reload();
    expect(await rankingTitles(page)).toEqual(["Rank Delta", "Rank Bravo", "Rank Alpha", "Rank Charlie", "Rank Echo"]);
  }).toPass();

  // Export: format 1, in rank order.
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: /Export my ranking/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^domata-movies-ranking-\d{4}-\d{2}-\d{2}\.csv$/);
  const rows = readFileSync(await file.path(), "utf8").split("\r\n");
  expect(rows[0]).toBe("rank,tmdb_id,imdb_id,title,year,tier,rating,comparisons,household_status,owned_on,best_format,rt_critic_score");
  expect(rows[1]).toMatch(/^1,900004,tt900004,Rank Delta,1994,OKAY,\d+\.\d,\d+,NOT_OWNED,,,60$/);
  expect(rows).toHaveLength(6);

  // Someone else (in another household) starts with nothing ranked: rankings are private.
  const other = await newSession(browser);
  await newOwner(other.page, "ranktwo", "The Others");
  await turnOnMedia(other.page);
  await other.page.goto("/media/movies/rank/list");
  await expect(other.page.getByText(/Your ranking is empty/)).toBeVisible();
  await other.page.goto("/media/movies/rank");
  await expect(showing(other.page)).toHaveText(/^Rank Alpha/);
});
