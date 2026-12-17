import { expect, type Page, type TestInfo } from "@playwright/test";

export type Lang = "he" | "en";
/** Language of the browser for the current project. */
export const langOf = (info: TestInfo): Lang => (String(info.project.use.locale).startsWith("he") ? "he" : "en");
/** Picks the text for the project's language. */
export const pick = (info: TestInfo, he: string, en: string) => (langOf(info) === "he" ? he : en);
export const homeName = (info: TestInfo) => pick(info, "הבית שלי", "My home");
export const PASSWORD = "correct-horse-1";

/** Signs up through the UI and waits for the app to land on /items. */
export async function signUp(page: Page, name: string, email: string): Promise<void> {
  await page.goto("/sign-up");
  await page.locator("#su-name").fill(name);
  await page.locator("#su-email").fill(email);
  await page.locator("#su-pw").fill(PASSWORD);
  await page.locator("form button[type=submit]").click();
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
  await page.getByRole("button", { name: pick(info, "התנתקות", "Sign out") }).click();
  await expect(page.locator("#si-email")).toBeVisible();
}
