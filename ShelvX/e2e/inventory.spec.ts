import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { adminCreateItem, householdIdOf, invite, seedLocation, uniqueEmail } from "./seed";
import { exact, itemRows, navLink, signUpReady, tr } from "./helpers";

test("add a location and an item, find it by brand, edit, trash and restore", async ({ page }, info) => {
  const email = uniqueEmail("inv");
  await invite(email);
  await signUpReady(page, "Dana", email);

  await navLink(page, info, "locations").click();
  await page.getByRole("button", { name: exact(tr(info, "locations.add")) }).click();
  await page.getByLabel(exact(tr(info, "locations.form.name"))).fill("Garage");
  await page.getByRole("button", { name: exact(tr(info, "locations.form.save")) }).click();
  await page.getByRole("list", { name: exact(tr(info, "nav.locations")) }).getByRole("link", { name: /Garage/ }).click();
  await page.getByRole("link", { name: exact(tr(info, "locations.addItem")) }).click();

  await page.getByLabel(exact(tr(info, "items.field.name"))).fill("Drill");
  await page.getByText(exact(tr(info, "items.more"))).click();
  await page.getByLabel(exact(tr(info, "items.field.brand"))).fill("Bosch");
  await page.getByRole("button", { name: exact(tr(info, "items.save")) }).click();
  await expect(page.getByRole("heading", { name: "Drill" })).toBeVisible();
  await expect(page.getByText(tr(info, "items.pending"), { exact: true })).toBeHidden(); // synced with the emulator

  await navLink(page, info, "items").click();
  await page.getByLabel(tr(info, "items.search")).fill("bosch");
  await expect(itemRows(page, info)).toHaveCount(1);
  await itemRows(page, info).getByRole("link", { name: /Drill/ }).click();
  await page.getByRole("link", { name: exact(tr(info, "items.edit")) }).click();
  await page.getByLabel(exact(tr(info, "items.field.quantity"))).fill("2");
  await page.getByRole("button", { name: exact(tr(info, "items.save")) }).click();
  await expect(page.getByText("2", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: exact(tr(info, "items.trash")) }).click();
  await expect(page).toHaveURL(/\/items$/);
  await expect(page.getByRole("status").filter({ hasText: "Drill" })).toBeVisible();
  await expect(itemRows(page, info)).toHaveCount(0);

  await page.goto("/trash");
  await expect(page.getByText("Drill")).toBeVisible();
  await page.getByRole("button", { name: new RegExp(`^${tr(info, "items.restore")}`) }).click();
  await navLink(page, info, "items").click();
  await expect(itemRows(page, info)).toHaveCount(1);
});

async function visibleMainControls(page: Page): Promise<number> {
  return page.evaluate(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>("main a[href], main button:not([disabled]), main input, main select, main textarea, main summary"))
      .filter((e) => e.offsetParent !== null && (e.tagName === "SUMMARY" || !e.closest("details:not([open])"))); // controls in a closed <details> are not focusable
    els.forEach((e, i) => e.setAttribute("data-e2e-idx", String(i)));
    return els.length;
  });
}

async function assertKeyboardReachable(page: Page, where: string): Promise<void> {
  const total = await visibleMainControls(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const seen = new Set<string>();
  for (let i = 0; i < total + 30; i++) {
    await page.keyboard.press("Tab");
    const idx = await page.evaluate(() => document.activeElement?.getAttribute("data-e2e-idx") ?? null);
    if (idx !== null) seen.add(idx);
  }
  const missing = await page.evaluate((reached) => Array.from(document.querySelectorAll<HTMLElement>("[data-e2e-idx]"))
    .filter((e) => !reached.includes(e.getAttribute("data-e2e-idx")!)).map((e) => `${e.tagName} ${e.textContent?.slice(0, 20)} tabindex=${e.tabIndex}`), [...seen]);
  expect(missing, `controls on ${where} that Tab never reached`).toEqual([]);
  expect(seen.size).toBe(total);
}

test("every new page fits the screen and its controls are reachable by keyboard", async ({ page }, info: TestInfo) => {
  const email = uniqueEmail("pages");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Garage");
  const sub = await seedLocation(hid, "Shelf 1", loc);
  const item = await adminCreateItem(hid, sub, "Drill", { brand: "Bosch", warrantyExpiresOn: "2030-01-01", tags: ["power"] });
  await adminCreateItem(hid, "gone", "Lost thing");
  const trashed = await adminCreateItem(hid, loc, "Old saw");
  await page.goto("/items");
  await expect(itemRows(page, info)).toHaveCount(3);
  // trash one through the UI so the trash page has content
  await page.goto(`/items/${trashed}`);
  await page.getByRole("button", { name: exact(tr(info, "items.trash")) }).click();

  for (const path of ["/items", "/items/new", `/items/${item}`, `/items/${item}/edit`, "/locations", `/locations/${loc}`, `/locations/${sub}`, "/trash", "/locations/unknown-id", "/items/unknown-id"]) {
    await page.goto(path);
    await expect(page.locator("main h1, main p").first()).toBeVisible();
    const fits = await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth);
    expect(fits, `horizontal overflow on ${path}`).toBe(true);
    await assertKeyboardReachable(page, path);
  }
});
