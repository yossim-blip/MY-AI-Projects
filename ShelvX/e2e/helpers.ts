import { expect, type Page, type TestInfo } from "@playwright/test";
import { verifyEmail } from "./seed";
import { readFileSync } from "node:fs";

export type Lang = "he" | "en";
/** Language of the browser for the current project. */
export const langOf = (info: TestInfo): Lang => (String(info.project.use.locale).startsWith("he") ? "he" : "en");
/** Picks the text for the project's language. */
export const pick = (info: TestInfo, he: string, en: string) => (langOf(info) === "he" ? he : en);
export const homeName = (info: TestInfo) => pick(info, "הבית שלי", "My home");
export const PASSWORD = "correct-horse-1";

const continueButton = (page: Page) => page.getByRole("button", { name: /I verified, continue|אימתתי, המשך/ });

/** Signs up through the UI and stops on the verify-email page. */
export async function signUpUnverified(page: Page, name: string, email: string): Promise<void> {
  await page.goto("/sign-up");
  await page.locator("#su-name").fill(name);
  await page.locator("#su-email").fill(email);
  await page.locator("#su-pw").fill(PASSWORD);
  await page.locator("form button[type=submit]").click();
  // The account exists only once this page shows; verifying earlier is a race.
  await expect(continueButton(page)).toBeVisible();
}

/** Signs up, verifies the email as the emailed link would, and continues. */
export async function signUp(page: Page, name: string, email: string): Promise<void> {
  await signUpUnverified(page, name, email);
  await verifyEmail(email);
  await continueButton(page).click();
}

/** Signs up an invited user and waits until setup finished and the app shows the items page. */
export async function signUpReady(page: Page, name: string, email: string): Promise<void> {
  await signUp(page, name, email);
  await expect(page).toHaveURL(/\/items$/);
  await expect(page.getByRole("banner")).toBeVisible();
}

/** Signs in through the UI. */
export async function signIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#si-email").fill(email);
  await page.locator("#si-pw").fill(password);
  await page.locator("form button[type=submit]").click();
}

/** Opens settings and signs out. */
export async function signOutViaSettings(page: Page, info: TestInfo): Promise<void> {
  await page.goto("/settings");
  await page.evaluate(() => { (window as unknown as { __beforeSignOut: boolean }).__beforeSignOut = true; });
  await page.getByRole("button", { name: pick(info, "התנתקות", "Sign out") }).click();
  await expect(page.locator("#si-email")).toBeVisible();
  // Sign-out wipes the device and then reloads the page; wait for that reload so a following navigation is not aborted by it.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __beforeSignOut?: boolean }).__beforeSignOut).catch(() => "navigating")).toBeUndefined();
}

const readJson = (name: string): unknown => JSON.parse(readFileSync(new URL(`../app/src/i18n/${name}.json`, import.meta.url), "utf8"));
const en = readJson("en");
const he = readJson("he");

/** App text for the project's language by translation key, e.g. `tr(info, "items.add")`. Keeps tests tied to the real strings. */
export function tr(info: TestInfo, key: string): string {
  const root = langOf(info) === "he" ? he : en;
  const value = key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], root);
  if (typeof value !== "string") throw new Error(`missing translation ${key}`);
  return value;
}

/** Exact-name regex for a translation key. */
export const exact = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

/** Main navigation link by section (`items`, `locations`, `warranty`, `settings`). */
export const navLink = (page: Page, info: TestInfo, section: string) =>
  page.getByRole("navigation", { name: tr(info, "nav.label") }).getByRole("link", { name: tr(info, `nav.${section}`) });

/** Rows of the items list. */
export const itemRows = (page: Page, info: TestInfo) =>
  page.getByRole("list", { name: exact(tr(info, "nav.items")) }).getByRole("listitem");

/**
 * Lets the service worker take control, so the app shell also opens offline after a reload.
 * (A worker installed on first load controls the page only from the next load on.)
 */
export async function readyForOffline(page: Page): Promise<void> {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

/** Fills the item form's name and saves, from `/items/new`. */
export async function saveNewItem(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.getByLabel(exact(tr(info, "items.field.name"))).fill(name);
  await page.getByRole("button", { name: exact(tr(info, "items.save")) }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}
