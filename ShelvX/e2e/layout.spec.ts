import { expect, test, type Locator, type Page } from "@playwright/test";
import { householdIdOf, invite, seedItems, seedLocation, uniqueEmail } from "./seed";
import { itemRows, signUp, signUpReady } from "./helpers";

async function noHorizontalOverflow(page: Page) {
  const fits = await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth);
  expect(fits, `horizontal overflow on ${page.url()}`).toBe(true);
}

test("signed-out pages fit the viewport", async ({ page }) => {
  for (const path of ["/sign-in", "/sign-up", "/reset-password"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    await noHorizontalOverflow(page);
  }
});

test("signed-in pages fit the viewport and navigation is placed by screen size", async ({ page }, info) => {
  const email = uniqueEmail("layout");
  await invite(email);
  await signUp(page, "Dana", email);
  await expect(page).toHaveURL(/\/items$/);
  const vp = page.viewportSize()!;
  const rtl = String(info.project.use.locale).startsWith("he");
  for (const path of ["/items", "/locations", "/warranty", "/settings", "/household"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    await noHorizontalOverflow(page);
    const box = (await page.getByRole("navigation").boundingBox())!;
    if (vp.width < 768) {
      expect(box.y + box.height, "nav at the bottom").toBeGreaterThan(vp.height - 2);
      expect(box.width).toBeGreaterThan(vp.width - 2);
    } else if (rtl) {
      expect(box.x + box.width, "nav at the inline start (right in RTL)").toBeGreaterThan(vp.width - 2);
    } else {
      expect(box.x, "nav at the inline start (left in LTR)").toBeLessThan(2);
    }
  }
});

test("pages keep their spacing, collapsible sections show an arrow, and an item opens at the top", async ({ page }) => {
  const email = uniqueEmail("spacing");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Shelf");
  await seedItems(hid, 30, loc);

  const gapBetween = async (above: Locator, below: Locator) =>
    (await below.boundingBox())!.y - ((await above.boundingBox())!.y + (await above.boundingBox())!.height);

  await page.goto("/locations");
  const list = page.locator("main ul").last();
  await expect(list).toBeVisible();
  expect(await gapBetween(page.locator("main h1 ~ button").first(), list), "space above the location list").toBeGreaterThanOrEqual(8);

  await page.goto("/items");
  const filters = page.locator("main details > summary").first();
  const arrow = await filters.evaluate((el) => getComputedStyle(el, "::before").content);
  expect(arrow, "a disclosure arrow before the summary").not.toMatch(/^(none|normal)$/);

  const last = itemRows(page, test.info()).last();
  await last.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await last.click();
  await expect(page).toHaveURL(/\/items\/[^/]+$/);
  await expect(page.locator("main dl")).toBeVisible(); // the URL changes a moment before the item page renders
  await expect.poll(() => page.evaluate(() => window.scrollY), { message: "item page starts at the top" }).toBe(0);
  const actions = page.locator("main .row:has(a.button.primary)");
  expect(await gapBetween(actions, page.locator("main dl")), "space between the actions and the details").toBeGreaterThanOrEqual(8);
});
