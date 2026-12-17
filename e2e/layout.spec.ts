import { expect, test, type Page } from "@playwright/test";
import { invite, uniqueEmail } from "./seed";
import { signUp } from "./helpers";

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
