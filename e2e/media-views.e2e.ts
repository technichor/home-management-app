import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { newOwner, seedCatalogMovies, seedRanking, test, turnOnMedia } from "./helpers";

// Movies of this test's own in the shared catalog, ranked last so they don't get in the way of other tests.
const MOVIES = [
  { tmdbId: 900301, title: "View Alpha", year: 2001, score: 81, rank: 990301 },
  { tmdbId: 900302, title: "View Bravo", year: 2002, score: 72, rank: 990302 },
  { tmdbId: 900303, title: "View Charlie", year: 2003, score: 63, rank: 990303 },
  { tmdbId: 900304, title: "View Delta", year: 2004, score: 54, rank: 990304 },
];

test("the views: favorites in my order, the collection, the wish list, and changing things from an item's details", async ({ page }) => {
  await seedCatalogMovies(MOVIES);
  const { email } = await newOwner(page, "mviews", "The Viewers");
  await turnOnMedia(page);
  // Bravo above Alpha: Bravo loved, Alpha liked.
  await seedRanking(email, [900302, 900301], (i) => (i === 0 ? "LOVE" : "LIKE"));

  // My favorites: my ranking, in its order, with my rank on each poster.
  await page.goto("/media/movies/favorites");
  await expect(page.locator(".media-card-title")).toHaveText(["View Bravo", "View Alpha"]);
  await expect(page.getByRole("button", { name: /^View Bravo/ }).getByLabel("My #1")).toBeVisible();

  // The wish list: both, since the household owns neither. The collection: empty.
  await page.getByRole("navigation", { name: "Section" }).getByRole("link", { name: "My wish list" }).click();
  await expect(page.locator(".media-card-title")).toHaveText(["View Bravo", "View Alpha"]);
  await page.getByRole("navigation", { name: "Section" }).getByRole("link", { name: "My collection" }).click();
  await expect(page.getByText(/The household doesn't own any movies yet/)).toBeVisible();

  // Search looks through every movie; an unseen one is marked wanted from its details.
  await page.getByRole("searchbox", { name: "Search movies" }).fill("View Delta");
  await page.getByRole("searchbox", { name: "Search movies" }).press("Enter");
  await expect(page).toHaveURL(/\/media\/movies\/all\?q=View\+Delta$/);
  await page.getByRole("button", { name: /^View Delta/ }).click();
  const details = page.getByRole("dialog");
  await details.getByRole("checkbox", { name: "Want it" }).check();
  await expect(details.getByText("On your wish list.")).toBeVisible();
  await details.getByRole("button", { name: "Close" }).click();

  // Owning Bravo, from its details, moves it from the wish list to the collection, with a small badge.
  await page.goto("/media/movies/wishlist");
  await expect(page.locator(".media-card-title")).toHaveText(["View Bravo", "View Alpha", "View Delta"]);
  await page.getByRole("button", { name: /^View Bravo/ }).click();
  await details.getByRole("button", { name: "Mark View Bravo owned" }).click();
  await page.locator(".ant-popover").filter({ hasText: "Where does the household own it?" }).getByLabel("Apple TV").click();
  await expect(details.getByText("Off your wish list: the household owns it.")).toBeVisible();
  await details.getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".media-card-title")).toHaveText(["View Alpha", "View Delta"]);
  await page.goto("/media/movies/collection");
  await expect(page.locator(".media-card-title")).toHaveText(["View Bravo"]);
  await expect(page.getByLabel("Owned: Apple TV")).toHaveText(/Digital/);

  // Changing a tier from the details: Alpha not for me leaves favorites and the wish list.
  await page.goto("/media/movies/favorites");
  await page.getByRole("button", { name: /^View Alpha/ }).click();
  await details.getByRole("combobox", { name: "My tier" }).click();
  await page.getByTitle("Not for me").click();
  await details.getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".media-card-title")).toHaveText(["View Bravo"]);

  // The filters are in a side pane.
  await page.goto("/media/movies/all?q=View");
  await page.getByRole("button", { name: /Filters/ }).click();
  await page.getByRole("combobox", { name: "Owned", exact: true }).click();
  await page.getByTitle("Owned", { exact: true }).click();
  await expect(page).toHaveURL(/owned=yes/);
  await expect(page.locator(".media-card-title")).toHaveText(["View Bravo"]);

  // Export: My favorites is every movie I've ranked, owned or not, with my fields and the household's.
  await page.goto("/media/movies/favorites");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: /Export/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^domata-movies-favorites-\d{4}-\d{2}-\d{2}\.csv$/);
  const rows = readFileSync(await file.path(), "utf8").split("\r\n");
  expect(rows[0]).toMatch(/^rank,tmdb_id,imdb_id,title,year,tier,rating,comparisons,household_status,owned_on,best_format,rt_critic_score,wanted,on_wish_list,/);
  expect(rows.slice(1).map((r) => r.split(",").slice(0, 11).join(","))).toEqual([
    expect.stringMatching(/^1,900302,tt900302,View Bravo,2002,LOVE,[\d.]+,\d+,OWNED,APPLE_TV,DIGITAL$/),
  ]);
});
