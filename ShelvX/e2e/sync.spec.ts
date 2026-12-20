import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { adminUpdateItem, householdIdOf, invite, seedItems, seedLocation, uniqueEmail } from "./seed";
import { signIn, signUp } from "./helpers";

interface SyncStats { fullSyncs: number; serverDocs: number }
const stats = (page: Page) => page.evaluate(() => (window as unknown as { __shelvxSync: SyncStats }).__shelvxSync);
const rows = (page: Page) => page.getByRole("list", { name: /items|פריטים/i }).getByRole("listitem");

/** A second "device": a new browser context with the same locale, size and time zone. */
async function newDevice(browser: Browser, info: TestInfo) {
  const { baseURL, viewport, locale, timezoneId, hasTouch } = info.project.use;
  return browser.newContext({ baseURL, viewport, locale, timezoneId, hasTouch });
}

/** Signs up on one device, seeds 50 items, and returns a second device signed in with a full first sync. */
async function setup(browser: Browser, page: Page, info: TestInfo) {
  const email = uniqueEmail("sync");
  await invite(email);
  await signUp(page, "Dana", email);
  await expect(page).toHaveURL(/\/items$/);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Garage");
  await seedItems(hid, 50, loc);
  const ctx = await newDevice(browser, info);
  const second = await ctx.newPage();
  await signIn(second, email);
  await expect(rows(second)).toHaveCount(50);
  return { email, hid, ctx, second };
}

test("a first load shows all 50 items; a reload reads almost nothing", async ({ browser, page }, info) => {
  const { ctx, second } = await setup(browser, page, info);
  expect((await stats(second)).fullSyncs).toBe(2); // one per collection: items and locations
  await second.reload();
  await expect(rows(second)).toHaveCount(50);
  const s = await stats(second);
  expect(s.fullSyncs).toBe(0);
  expect(s.serverDocs).toBeLessThanOrEqual(5);
  await ctx.close();
});

test("another client's edit appears in the open page without a reload", async ({ browser, page }, info) => {
  const { hid, ctx, second } = await setup(browser, page, info);
  await adminUpdateItem(hid, "seed7", { name: "Renamed by someone else" });
  await expect(second.getByText("Renamed by someone else")).toBeVisible();
  await expect(rows(second)).toHaveCount(50);
  await ctx.close();
});

test("a cleared device cache is rebuilt even though the sync cursor survives", async ({ browser, page }, info) => {
  const { ctx, second } = await setup(browser, page, info);
  await second.close();
  const blank = await ctx.newPage();
  await blank.goto("/manifest.webmanifest"); // same origin, no app code holding the database open
  const removed = await blank.evaluate(async () => {
    const dbs = (await indexedDB.databases()).map((d) => d.name ?? "").filter((n) => n.startsWith("firestore/"));
    await Promise.all(dbs.map((n) => new Promise((res) => { const r = indexedDB.deleteDatabase(n); r.onsuccess = r.onerror = r.onblocked = () => res(null); })));
    return dbs.length;
  });
  expect(removed).toBeGreaterThan(0);
  expect(await blank.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("shelvx.sync.")).length)).toBe(2);
  // The empty-state heading must never flash while the cache is being rebuilt.
  await blank.addInitScript(() => {
    (window as unknown as { __sawEmpty: boolean }).__sawEmpty = false;
    new MutationObserver(() => {
      if (document.querySelector(".empty")) (window as unknown as { __sawEmpty: boolean }).__sawEmpty = true;
    }).observe(document, { childList: true, subtree: true });
  });
  await blank.goto("/items");
  await expect(rows(blank)).toHaveCount(50);
  expect(await blank.evaluate(() => (window as unknown as { __sawEmpty: boolean }).__sawEmpty)).toBe(false);
  expect((await stats(blank)).fullSyncs).toBe(2); // items and locations, each rebuilt once
  await ctx.close();
});
