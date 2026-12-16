import { expect } from "@playwright/test";
import { newOwner, newSession, addMember, test } from "./helpers";

test("Media is off until a person turns it on, only for them, and turning it off hides it again", async ({ page, browser }) => {
  await newOwner(page, "mediaopt", "The Watchers");
  const member = await addMember(browser, page, "mediaopt-m");

  // Off by default: no nav entry, and the pages send you to turn it on.
  await page.goto("/home");
  await expect(page.locator(".sidebar").getByRole("link", { name: "Media" })).toHaveCount(0);
  await page.goto("/media/movies/catalog");
  await expect(page).toHaveURL(/\/account(#media)?$/);
  await expect(page.getByRole("button", { name: "Turn on Media" })).toBeVisible();

  // Turning it on opens the welcome, and Media appears in the nav.
  await page.getByRole("button", { name: "Turn on Media" }).click();
  await expect(page).toHaveURL(/\/media\/welcome$/);
  await expect(page.getByRole("heading", { name: "Welcome to Media" })).toBeVisible();
  await page.getByRole("link", { name: "Start ranking movies" }).click();
  await expect(page).toHaveURL(/\/media\/movies\/rank\/sort$/);
  await expect(page.locator(".sidebar").getByRole("link", { name: "Media" })).toBeVisible();
  await page.locator(".sidebar").getByRole("link", { name: "Media" }).click();
  await expect(page).toHaveURL(/\/media\/movies\/favorites$/);
  for (const section of ["My favorites", "My collection", "My wish list", "All movies", "My lists"]) {
    await expect(page.getByRole("navigation", { name: "Section" }).getByRole("link", { name: section })).toBeVisible();
  }
  await page.getByRole("link", { name: "Edit media" }).click();
  await expect(page).toHaveURL(/\/media\/movies\/catalog$/);
  for (const section of ["Catalog", "Rank", "Import/Export"]) {
    await expect(page.getByRole("navigation", { name: "Edit media" }).getByRole("link", { name: section })).toBeVisible();
  }
  await page.getByRole("link", { name: "Done editing" }).click();
  await expect(page).toHaveURL(/\/media\/movies\/favorites$/);

  // Someone else in the household still doesn't see it.
  await member.page.goto("/home");
  await expect(member.page.locator(".sidebar").getByRole("link", { name: "Media" })).toHaveCount(0);
  await member.page.goto("/media");
  await expect(member.page).toHaveURL(/\/account(#media)?$/);

  // Turning it off hides it again.
  await page.goto("/account");
  await page.getByRole("button", { name: "Turn Media off" }).click();
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("button", { name: "Turn on Media" })).toBeVisible();
  await expect(page.locator(".sidebar").getByRole("link", { name: "Media" })).toHaveCount(0);
  await page.goto("/media");
  await expect(page).toHaveURL(/\/account(#media)?$/);
});

test("an exported list re-imports cleanly into another household's new list", async ({ page, browser }) => {
  await newOwner(page, "listcsv", "The Exporters");
  await page.goto("/lists");
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByPlaceholder("e.g. Costco run").fill("Camping, gear");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/lists\/[a-z0-9]+$/);
  const add = page.getByPlaceholder(/Add an item and press Enter/);
  for (const item of ["Tent", 'Stove "mini"', "Lantern, LED"]) {
    await add.fill(item);
    await add.press("Enter");
    await expect(page.getByText(item, { exact: true })).toBeVisible();
  }

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: /Export CSV/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^camping-gear-\d{4}-\d{2}-\d{2}\.csv$/);
  const path = await file.path();

  const other = await newSession(browser);
  await newOwner(other.page, "listcsv2", "The Importers");
  await other.page.goto("/lists");
  await other.page.getByRole("button", { name: "New list" }).click();
  await other.page.getByPlaceholder("e.g. Costco run").fill("Copy");
  await other.page.getByRole("button", { name: "Create" }).click();
  await expect(other.page).toHaveURL(/\/lists\/[a-z0-9]+$/);
  await other.page.getByRole("button", { name: "Import CSV" }).click();
  await other.page.locator('input[type="file"]').setInputFiles(path);
  await other.page.getByRole("button", { name: "Add 3 items" }).click();
  for (const item of ["Tent", 'Stove "mini"', "Lantern, LED"]) {
    await expect(other.page.getByText(item, { exact: true })).toBeVisible();
  }
});
