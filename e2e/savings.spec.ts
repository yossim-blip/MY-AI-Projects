import { expect, test } from "@playwright/test";
import { adminCreateItem, householdIdOf, invite, seedLocation, setSavings, uniqueEmail } from "./seed";
import { signUp, signUpReady, tr } from "./helpers";
import { jpegBuffer } from "./images";

test.afterEach(() => setSavings(false));

test("savings mode refuses uploads and new people, and leaves existing data available", async ({ page, browser }, info) => {
  const email = uniqueEmail("sv");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const id = await adminCreateItem(hid, await seedLocation(hid, "Shelf"), "Drill");
  await page.goto(`/items/${id}`);
  await expect(page.getByRole("heading", { name: "Drill" })).toBeVisible();

  await setSavings(true);
  await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await jpegBuffer(page, 400, 300) });
  await expect(page.getByText(tr(info, "files.error.paused"))).toBeVisible();

  const { baseURL, viewport, locale } = info.project.use;
  const newcomer = await (await browser.newContext({ baseURL, viewport, locale })).newPage();
  const other = uniqueEmail("sv");
  await invite(other);
  await signUp(newcomer, "Noa", other);
  await expect(newcomer.getByRole("heading", { name: tr(info, "auth.paused.title") })).toBeVisible();

  await setSavings(false);
  await newcomer.getByRole("button", { name: tr(info, "auth.setupError.retry") }).click();
  await expect(newcomer).toHaveURL(/\/items$/);
});
