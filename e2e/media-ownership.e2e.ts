import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { newOwner, newSession, seedCatalogMovies, test, turnOnMedia } from "./helpers";

// Movies of this test's own in the shared catalog, ranked last so they don't get in the way of the ranking test's triage.
const MOVIES = [
  { tmdbId: 900101, title: "Own Alpha", year: 2001, score: 81, rank: 990001 },
  { tmdbId: 900102, title: "Own Bravo", year: 2002, score: 72, rank: 990002 },
  { tmdbId: 900103, title: "Own Charlie", year: 2003, score: 63, rank: 990003 },
];

const HEADER = "media_type,tmdb_id,imdb_id,title,year,status,owned_on,best_format";
// Bravo newly owned on two platforms; Alpha's disc upgraded to 4K; one not in the catalog; one bad row.
const FILE = [
  HEADER,
  "MOVIE,900102,tt900102,Own Bravo,2002,OWNED,MOVIES_ANYWHERE;APPLE_TV,DIGITAL",
  "MOVIE,900101,,Own Alpha,2001,OWNED,DISC,UHD_BLURAY",
  "MOVIE,987654321,,Not Here,1999,OWNED,DISC,DVD",
  "MOVIE,900103,,Own Charlie,2003,MAYBE,,",
].join("\n");

async function chooseFile(page: Page, text: string, name = "ownership.csv") {
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
}

test("household ownership: by hand, by import with a preview, export; another household sees none of it", async ({ page, browser }) => {
  await seedCatalogMovies(MOVIES);
  await newOwner(page, "ownone", "The Owners");
  await turnOnMedia(page);

  // By hand: one tap marks Alpha owned, then a Blu-ray disc.
  await page.goto("/media/movies/catalog?q=Own+Alpha");
  await page.getByRole("button", { name: "Mark Own Alpha owned" }).click();
  const where = page.locator(".ant-popover").filter({ hasText: "Where does the household own it?" });
  // Each choice is saved, then shown.
  await where.getByLabel("Disc").click();
  await expect(page.getByRole("button", { name: "Own Alpha: owned, Disc" })).toBeVisible();
  await where.getByLabel("Blu-ray").click();
  await expect(page.getByRole("button", { name: "Own Alpha: owned, Blu-ray disc" })).toBeVisible();

  // Import: a preview first, in plain words; nothing changes until Apply.
  await page.goto("/media/movies/import-export");
  await chooseFile(page, FILE);
  await expect(page.getByText(/This import would change 2 movies: 1 newly owned, 1 with a different format or place, 0 now not owned/)).toBeVisible();
  await expect(page.getByText("1 row isn't in the catalog and will be skipped.")).toBeVisible();
  await expect(page.getByText('Row 5, column status: must be OWNED or NOT_OWNED, not "MAYBE"')).toBeVisible();

  // The rows that aren't in the catalog download, for a superuser to add.
  const missing = page.waitForEvent("download");
  await page.getByRole("button", { name: /Download/ }).click();
  expect(readFileSync(await (await missing).path(), "utf8").split("\r\n")).toEqual([HEADER, "MOVIE,987654321,,Not Here,1999,OWNED,DISC,DVD"]);

  await page.getByRole("button", { name: "Apply 2 changes" }).click();
  await expect(page.getByText("Import applied: 1 newly owned, 1 changed, 0 now not owned.")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "ownership.csv" })).toContainText("1 owned, 1 changed, 0 not owned");

  // The same file again changes nothing.
  await chooseFile(page, FILE, "again.csv");
  await expect(page.getByText(/Nothing would change/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Nothing to apply" })).toBeDisabled();

  // What the import did shows in the catalog, with who changed it and how.
  await page.goto("/media/movies/catalog?q=Own&owned=yes");
  await expect(page.getByRole("button", { name: "Own Alpha: owned, 4K disc" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Own Bravo: owned, Movies Anywhere · Apple TV" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark Own Charlie owned" })).toHaveCount(0);
  await page.goto("/media/movies/catalog?q=Own&owned=upgrades");
  await expect(page.locator(".media-card-title")).toHaveText(["Own Bravo"]);
  await page.getByRole("button", { name: /^Own Bravo(?!:)/ }).click();
  await expect(page.getByRole("dialog").getByText(/Marked owned by .* in an import on/)).toBeVisible();

  // Export: format 2, everything owned.
  await page.goto("/media/movies/import-export");
  const exported = page.waitForEvent("download");
  await page.getByRole("link", { name: /Household ownership/ }).click();
  const rows = readFileSync(await (await exported).path(), "utf8").split("\r\n");
  expect(rows).toEqual([HEADER, "MOVIE,900101,tt900101,Own Alpha,2001,OWNED,DISC,UHD_BLURAY", "MOVIE,900102,tt900102,Own Bravo,2002,OWNED,MOVIES_ANYWHERE;APPLE_TV,DIGITAL"]);

  // Another household sees none of it.
  const other = await newSession(browser);
  await newOwner(other.page, "owntwo", "The Neighbours");
  await turnOnMedia(other.page);
  await other.page.goto("/media/movies/catalog?q=Own");
  for (const m of MOVIES) await expect(other.page.getByRole("button", { name: `Mark ${m.title} owned` })).toBeVisible();
  await other.page.goto("/media/movies/import-export");
  await expect(other.page.getByText("No imports yet.")).toBeVisible();
});
