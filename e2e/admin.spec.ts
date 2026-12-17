import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { adminCallStatus, adminCreateItem, createAdmin, docExists, householdIdOf, idTokenOf, invite, seedLocation, uidOf, uniqueEmail } from "./seed";
import { PASSWORD, exact, itemRows, signIn, signUpReady, tr } from "./helpers";

test.describe.configure({ timeout: 60_000 });

const button = (page: Page, name: string) => page.getByRole("button", { name: exact(name) });
const confirm = (page: Page, info: TestInfo) => button(page, tr(info, "admin.yes")).click();
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** A second person's device. */
async function adminDevice(browser: Browser, info: TestInfo): Promise<Page> {
  const { baseURL, viewport, locale, timezoneId, hasTouch } = info.project.use;
  const page = await (await browser.newContext({ baseURL, viewport, locale, timezoneId, hasTouch })).newPage();
  const email = uniqueEmail("admin");
  await createAdmin(email, PASSWORD);
  await signIn(page, email);
  await expect(page).toHaveURL(/\/items$/);
  return page;
}
/** "Dana" on `page`, with one item. */
async function person(page: Page) {
  const email = uniqueEmail("dana");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  await adminCreateItem(hid, await seedLocation(hid, "Shelf"), "Drill");
  await expect(page.getByText("Drill")).toBeVisible();
  return { email, hid, uid: (await uidOf(email))! };
}
async function askDeletion(page: Page, info: TestInfo, type: "account" | "household") {
  await page.goto(`/delete-${type}`);
  await page.locator("#del-pw").fill(PASSWORD);
  await button(page, tr(info, `account.${type}.submit`)).click();
}
async function approve(admin: Page, info: TestInfo, email: string) {
  await admin.goto("/admin/deletions");
  const row = admin.getByRole("list", { name: exact(tr(info, "admin.nav.deletions")) }).getByRole("listitem").filter({ hasText: email });
  await row.getByRole("button", { name: exact(tr(info, "admin.deletions.approve")) }).click();
  expect(await fits(admin)).toBe(true);
  await row.getByRole("button", { name: exact(tr(info, "admin.yes")) }).click();
  await expect(admin.getByText(exact(tr(info, "admin.deletions.result.completed")))).toBeVisible();
}

test("a person who is not an administrator gets neither the screens nor the function", async ({ page }) => {
  const { email } = await person(page);
  await page.goto("/admin/users");
  await expect(page).toHaveURL(/\/items$/);
  expect(await adminCallStatus(await idTokenOf(email, PASSWORD))).toBe(403);
});

test("suspending signs the person out and clears their device; releasing gives everything back", async ({ page, browser }, info) => {
  const { email, hid } = await person(page);
  const admin = await adminDevice(browser, info);
  await admin.goto("/admin");
  await admin.getByLabel(exact(tr(info, "admin.users.search"))).fill(email);
  await button(admin, tr(info, "admin.users.submit")).click();
  await button(admin, email).click();
  await button(admin, tr(info, "admin.users.suspend")).click();
  expect(await fits(admin)).toBe(true);
  await confirm(admin, info);
  await expect(button(admin, tr(info, "admin.users.unsuspend"))).toBeVisible();

  await expect(page.locator("#si-email")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate((id) => Object.keys(localStorage).some((k) => k.includes(id)), hid)).toBe(false);
  await signIn(page, email);
  await expect(page.getByText(tr(info, "auth.error.disabled"))).toBeVisible();

  await button(admin, tr(info, "admin.users.unsuspend")).click();
  await confirm(admin, info);
  await expect(button(admin, tr(info, "admin.users.suspend"))).toBeVisible();
  await signIn(page, email);
  await expect(itemRows(page, info)).toHaveCount(1);
});

test("an account deletion can be cancelled, and is carried out only after an approval", async ({ page, browser }, info) => {
  const { email, hid, uid } = await person(page);
  await askDeletion(page, info, "account");
  await expect(page.getByRole("heading", { name: tr(info, "account.pending.title") })).toBeVisible({ timeout: 20_000 });
  expect(await fits(page)).toBe(true);
  await button(page, tr(info, "account.pending.cancel")).click();
  await expect(page.getByText("Drill")).toBeVisible();

  await askDeletion(page, info, "account");
  await expect(page.getByRole("heading", { name: tr(info, "account.pending.title") })).toBeVisible({ timeout: 20_000 });
  expect(await docExists(`households/${hid}`)).toBe(true);
  await approve(await adminDevice(browser, info), info, email);
  expect(await docExists(`households/${hid}`)).toBe(false);
  expect(await docExists(`users/${uid}`)).toBe(false);
  expect(await uidOf(email)).toBeNull();
  await page.reload();
  await expect(page.locator("#si-email")).toBeVisible();
});

test("a household deletion waits for an approval, and the owner goes on with a new household", async ({ page, browser }, info) => {
  const { email, hid } = await person(page);
  await askDeletion(page, info, "household");
  await expect(page.getByText(tr(info, "sharing.page.deletionWaiting"))).toBeVisible();
  await button(page, tr(info, "sharing.page.deletionCancel")).click();
  await expect(page.getByText(tr(info, "sharing.page.deletionCancelled"))).toBeVisible();

  await askDeletion(page, info, "household");
  await expect(page.getByText(tr(info, "sharing.page.deletionWaiting"))).toBeVisible();
  await approve(await adminDevice(browser, info), info, email);
  expect(await docExists(`households/${hid}`)).toBe(false);
  await expect.poll(() => householdIdOf(email)).not.toBe(hid);
  await page.goto("/items");
  await expect(page.getByText(tr(info, "empty.items.title"))).toBeVisible({ timeout: 20_000 });
});

test("a reported problem reaches the administrator, without the item it was about", async ({ page, browser }, info) => {
  const { uid } = await person(page);
  await page.goto("/settings");
  await page.getByRole("link", { name: exact(tr(info, "report.title")) }).click();
  await page.locator("#rp-note").fill(`It froze ${uid}`);
  await button(page, tr(info, "report.send")).click();
  await expect(page.getByText(tr(info, "report.sent"))).toBeVisible();

  const admin = await adminDevice(browser, info);
  await admin.goto("/admin/failures");
  const row = admin.getByRole("list", { name: exact(tr(info, "admin.failures.reports")) }).getByRole("listitem").filter({ hasText: `It froze ${uid}` });
  await expect(row).toContainText("/report");
  expect(await fits(admin)).toBe(true);
  await row.getByRole("button", { name: exact(tr(info, "admin.failures.resolve")) }).click();
  await expect(row).toHaveCount(0);
  for (const section of ["users", "beta", "system"]) {
    await admin.goto(`/admin/${section}`);
    await expect(admin.getByRole("heading", { name: exact(tr(info, `admin.nav.${section}`)) })).toBeVisible();
    expect(await fits(admin), section).toBe(true);
  }
});
