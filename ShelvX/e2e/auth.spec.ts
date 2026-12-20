import { expect, test } from "@playwright/test";
import { householdCountOwnedBy, createAuthUser, invite, uidOf, uniqueEmail, userDocExists } from "./seed";
import { PASSWORD, homeName, pick, signIn, signOutViaSettings, signUp, signUpUnverified } from "./helpers";

test("invited user signs up and lands on /items with the personal household", async ({ page }, info) => {
  const email = uniqueEmail("signup");
  await invite(email);
  await signUp(page, "Dana", email);
  await expect(page).toHaveURL(/\/items$/);
  await expect(page.getByRole("banner")).toContainText(homeName(info));
});

test("reload, sign out and sign in again keeps one household", async ({ page }, info) => {
  const email = uniqueEmail("again");
  await invite(email);
  await signUp(page, "Dana", email);
  await expect(page.getByRole("banner")).toContainText(homeName(info));
  await page.reload();
  await expect(page.getByRole("banner")).toContainText(homeName(info));
  await signOutViaSettings(page, info);
  await signIn(page, email);
  await expect(page.getByRole("banner")).toContainText(homeName(info));
  const uid = await uidOf(email);
  expect(await householdCountOwnedBy(uid!)).toBe(1);
});

test("invited but unverified user must verify first and gets no profile", async ({ page }, info) => {
  const email = uniqueEmail("unverified");
  await invite(email);
  await signUpUnverified(page, "Dana", email);
  await expect(page.getByRole("heading", { name: pick(info, "אימות כתובת אימייל", "Verify your email") })).toBeVisible();
  expect(await userDocExists((await uidOf(email))!)).toBe(false);
});

test("uninvited user sees the not-invited page and gets no profile", async ({ page }, info) => {
  const email = uniqueEmail("nope");
  await signUp(page, "Eve", email);
  await expect(page.getByRole("heading", { name: pick(info, "עדיין אינך ברשימת הבטא", "You are not on the beta list yet") })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  const uid = await uidOf(email);
  expect(await userDocExists(uid!)).toBe(false);
});

test("changing the language in settings flips text and direction and persists", async ({ page }, info) => {
  const email = uniqueEmail("lang");
  await invite(email);
  await signUp(page, "Dana", email);
  await expect(page).toHaveURL(/\/items$/);
  await page.goto("/settings");
  const startHe = pick(info, "he", "en") === "he";
  await page.locator("#st-lang").selectOption(startHe ? "en" : "he");
  const dir = startHe ? "ltr" : "rtl";
  await expect(page.getByRole("status")).toBeVisible(); // saved to the profile
  await expect(page.locator("html")).toHaveAttribute("dir", dir);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(startHe ? "Settings" : "הגדרות");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("dir", dir);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(startHe ? "Settings" : "הגדרות");
});

test("wrong password shows a translated alert without a raw code", async ({ page }) => {
  const email = uniqueEmail("wrongpw");
  await createAuthUser(email, PASSWORD);
  await signIn(page, email, "not-the-password");
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).not.toContainText("auth/");
  expect((await alert.textContent())!.trim().length).toBeGreaterThan(5);
});
