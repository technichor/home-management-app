import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { addMember, newOwner, seedCatalogMovies, seedRanking, test, turnOnMedia } from "./helpers";

// Movies of this test's own in the shared catalog, ranked last so they don't get in the way of the ranking test.
const MOVIES = [
  { tmdbId: 900201, title: "List Alpha", year: 2011, score: 70, rank: 995001 },
  { tmdbId: 900202, title: "List Bravo", year: 2012, score: 80, rank: 995002 },
  { tmdbId: 900203, title: "List Charlie", year: 2013, score: 90, rank: 995003 },
];

const rows = (page: Page) => page.locator(".media-list-row .media-ranking-title").evaluateAll((els) => els.map((e) => e.firstChild?.textContent));

test("media lists: add from the catalog, follow the ranking or keep their own order, share, export, import", async ({ page, browser }) => {
  await seedCatalogMovies(MOVIES);
  const { email } = await newOwner(page, "mlists", "The Listers");
  await turnOnMedia(page);
  const mate = await addMember(browser, page, "mlists-mate");
  await turnOnMedia(mate.page);

  // "Add to list" on a catalog card makes a new list with it.
  await page.goto("/media/movies/catalog?q=List+Alpha");
  await page.getByRole("button", { name: "Add List Alpha to a list" }).click();
  await page.getByRole("textbox", { name: "New list name" }).fill("Movie night");
  await page.getByRole("textbox", { name: "New list name" }).press("Enter");
  await expect(page.getByRole("checkbox", { name: "Movie night" })).toBeChecked();

  // My lists, then the list itself: more are added by searching the catalog (never typed).
  await page.goto("/media/movies/lists");
  await page.getByRole("link", { name: /Movie night/ }).click();
  await expect(page).toHaveURL(/\/lists\/[a-z0-9]+$/);
  const listUrl = page.url();
  for (const title of ["List Charlie", "List Bravo"]) {
    await page.getByRole("combobox", { name: "Add a movie" }).fill(title);
    await page.getByTitle(new RegExp(`^${title}`)).click();
    await expect(page.locator(".media-list-row", { hasText: title })).toBeVisible();
  }
  await expect(page.getByPlaceholder(/Add an item/)).toHaveCount(0);

  // Following the ranking: ranked ones in rank order, the rest after in the order added.
  await expect.poll(() => rows(page)).toEqual(["List Alpha", "List Charlie", "List Bravo"]);
  await seedRanking(email, [900202, 900203]);
  await page.reload();
  await expect.poll(() => rows(page)).toEqual(["List Bravo", "List Charlie", "List Alpha"]);

  // Its own order keeps what it showed, and stays put when the ranking changes.
  await page.getByText("Own order", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Drag List Alpha" })).toBeVisible();
  await seedRanking(email, [900201, 900203, 900202]);
  await page.reload();
  await expect.poll(() => rows(page)).toEqual(["List Bravo", "List Charlie", "List Alpha"]);

  // Personal to start with: the household mate doesn't see it until it's shared with the household.
  await mate.page.goto("/media/movies/lists");
  await expect(mate.page.getByText("No movie lists yet.")).toBeVisible();
  await page.getByRole("button", { name: /Share/ }).click();
  await page.getByRole("switch", { name: "Share with the household" }).click();
  await expect(page.getByRole("switch", { name: "Share with the household" })).toBeChecked();
  await page.keyboard.press("Escape");
  await mate.page.reload();
  await mate.page.getByRole("link", { name: /Movie night/ }).click();
  await expect.poll(() => rows(mate.page)).toEqual(["List Bravo", "List Charlie", "List Alpha"]);
  await expect(mate.page.getByText("Love it")).toHaveCount(0);
  await mate.page.goto("/lists");
  await expect(mate.page.getByRole("link", { name: /Movie night/ }).getByLabel("Movies list")).toBeVisible();

  // Export: the ranking file's format, rank = place in the list.
  await page.goto(listUrl);
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: /Export CSV/ }).click();
  const lines = readFileSync(await (await download).path(), "utf8").split("\r\n");
  expect(lines[0]).toBe("rank,tmdb_id,imdb_id,title,year,tier,rating,comparisons,household_status,owned_on,best_format,rt_critic_score");
  expect(lines.slice(1).map((l) => l.split(",").slice(0, 4).join(","))).toEqual(["1,900202,tt900202,List Bravo", "2,900203,tt900203,List Charlie", "3,900201,tt900201,List Alpha"]);

  // Import by TMDB id: appended, with unknown ids reported.
  await page.locator(".media-list-row", { hasText: "List Alpha" }).getByRole("button", { name: "Remove List Alpha" }).click();
  await expect(page.locator(".media-list-row", { hasText: "List Alpha" })).toHaveCount(0);
  await page.getByRole("button", { name: /Import CSV/ }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "add.csv", mimeType: "text/csv", buffer: Buffer.from("tmdb_id,title\n900201,List Alpha\n123456789,Unknown\n") });
  await expect(page.getByText("Added 1. not in the catalog: 123456789.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(() => rows(page)).toEqual(["List Bravo", "List Charlie", "List Alpha"]);
});

test("Save top N as a list from the ranking board", async ({ page }) => {
  await seedCatalogMovies(MOVIES);
  const { email } = await newOwner(page, "mtop", "The Toppers");
  await turnOnMedia(page);
  await seedRanking(email, [900203, 900201, 900202]);
  // (The old My ranking address goes to the board.)
  await page.goto("/media/movies/rank/list");
  await expect(page).toHaveURL(/\/media\/movies\/rank$/);
  await page.getByText("Top 100").click();
  await page.getByRole("spinbutton", { name: "How many" }).fill("2");
  await page.getByRole("button", { name: "Save as list" }).click();
  await expect(page).toHaveURL(/\/lists\/[a-z0-9]+$/);
  await expect(page.getByRole("heading", { name: /^My top 2 \(/ })).toBeVisible();
  await expect.poll(() => rows(page)).toEqual(["List Charlie", "List Alpha"]);
});
