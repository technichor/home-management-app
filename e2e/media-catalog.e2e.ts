import { expect } from "@playwright/test";
import { gotoMissing, makeSuperuser, newOwner, newSession, test, turnOnMedia } from "./helpers";

// The catalog is shared by every household (and every test), so this is the one test that seeds it.
test("a superuser seeds the movie catalog, fetches critic scores, adds and retires a movie; members browse it", async ({ page, browser }) => {
  const { email } = await newOwner(page, "mediaadmin", "The Curators");

  // Not a superuser yet: the admin page doesn't exist.
  const missing = await gotoMissing(page, "/admin/media");
  expect(missing?.status()).toBe(404);

  await makeSuperuser(email);
  await page.goto("/admin/media");
  await expect(page.getByText("Media catalogs")).toBeVisible();
  const movies = page.locator(".ant-card").filter({ hasText: "Movies" });

  // A smaller catalog than the stand-in's 60 movies, so the seed stops at the size.
  await movies.getByRole("spinbutton", { name: "Catalog size" }).fill("40");
  await movies.getByRole("button", { name: "Save size" }).click();
  await expect(page.getByText("Catalog size saved")).toBeVisible();

  await movies.getByRole("button", { name: "Seed / refresh the catalog" }).click();
  await expect(movies.getByText(/Seed finished/)).toBeVisible({ timeout: 30_000 });

  await movies.getByRole("button", { name: "Fetch critic scores" }).click();
  await expect(movies.getByText("Every critic score has been fetched.")).toBeVisible({ timeout: 30_000 });
  await expect(movies.getByText(/Critic scores:/)).toContainText("0 to go");

  // Add one that isn't in the top list, by its TMDB id.
  await movies.getByRole("spinbutton", { name: "TMDB id" }).fill("5000");
  await movies.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("Added Extra Film (2001)")).toBeVisible();

  // Retire one.
  await movies.getByRole("searchbox", { name: "Find a movie" }).fill("Movie 2");
  await movies.getByRole("searchbox", { name: "Find a movie" }).press("Enter");
  const row = movies.getByRole("row").filter({ hasText: /^Movie 2 \(/ });
  await row.getByRole("button", { name: "Retire" }).click();
  await expect(row.getByText("Retired")).toBeVisible();

  // A member with Media on browses it. (Other tests add movies of their own, so no totals here.)
  const member = await newSession(browser);
  await newOwner(member.page, "mediabrowse", "The Browsers");
  await turnOnMedia(member.page);
  await member.page.goto("/media/movies/catalog?q=Extra+Film");
  await expect(member.page.locator(".media-card-title", { hasText: "Extra Film" })).toBeVisible();
  // The retired one is gone; Movie 20 to 29 still match the search.
  await member.page.goto("/media/movies/catalog?q=Movie+2");
  await expect(member.page.locator(".media-card-title", { hasText: "Movie 20" })).toBeVisible();
  await expect(member.page.locator(".media-card-title").filter({ hasText: /^Movie 2$/ })).toHaveCount(0);
  await expect(member.page.getByText(/not endorsed or certified by TMDB/)).toBeVisible();

  await member.page.getByRole("searchbox", { name: "Search movies" }).fill("heat");
  await member.page.getByRole("searchbox", { name: "Search movies" }).press("Enter");
  await expect(member.page).toHaveURL(/q=heat/);
  await member.page.getByRole("button", { name: /^Heat/ }).click();
  const drawer = member.page.getByRole("dialog");
  await expect(drawer.getByText("Rotten Tomatoes 88% · Metascore 76 · IMDb 8.3")).toBeVisible();
  await expect(drawer.getByText("2h 50m")).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Open on TMDB" })).toHaveAttribute("href", "https://www.themoviedb.org/movie/949");

  // Best reviewed first puts Heat (88%) near the top; the table view works too.
  await member.page.goto("/media/movies/catalog?sort=score&view=table");
  await expect(member.page.getByRole("table")).toBeVisible();
  await expect(member.page.getByRole("row").nth(1)).toContainText(/RT \d+%/);
});
