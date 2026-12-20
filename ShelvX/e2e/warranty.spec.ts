import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { addDays, todayIn } from "@shelvx/shared";
import { adminCreateItem, deviceCount, deviceTokens, householdIdOf, invite, messagesTo, runAlertJob, seedLocation, serverProfile, uniqueEmail } from "./seed";
import { exact, navLink, pick, readyForOffline, signOutViaSettings, signUpReady, tr } from "./helpers";

test.describe.configure({ timeout: 60_000 });

const today = () => todayIn("Asia/Jerusalem", new Date());
/** 07:30 UTC today: morning in Israel in summer and in winter. */
const morning = () => new Date(`${today()}T07:30:00Z`);
const pushSwitch = (page: Page, info: TestInfo) => page.getByRole("switch", { name: exact(tr(info, "alerts.push")) });
const emailSwitch = (page: Page, info: TestInfo, email: string) => page.getByRole("switch", { name: tr(info, "alerts.email").replace("{{email}}", email) });

/**
 * Answers the permission question in the page. The headless test browser has no notifications and always reports them as
 * blocked, so showing one is tested in app/src/alerts/pushSw.test.ts and on real devices.
 */
const answerPermission = (page: Page, answer: NotificationPermission) => page.addInitScript((a) => {
  const key = "e2e.permission";
  Object.defineProperty(Notification, "permission", { get: () => sessionStorage.getItem(key) ?? "default" });
  Notification.requestPermission = async () => { sessionStorage.setItem(key, a); return a; };
}, answer);

async function home(page: Page) {
  const email = uniqueEmail("wa");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  return { email, hid, loc: await seedLocation(hid, "Shelf") };
}

test("the warranty page follows a date that was just edited", async ({ page }, info) => {
  const { hid, loc } = await home(page);
  await adminCreateItem(hid, loc, "Old kettle", { warrantyExpiresOn: addDays(today(), -10) });
  const id = await adminCreateItem(hid, loc, "Drill", { warrantyExpiresOn: addDays(today(), 200) });
  await page.goto("/warranty");
  await expect(page.getByRole("list", { name: exact(tr(info, "warranty.expired")) }).getByRole("listitem")).toContainText("Old kettle");
  await expect(page.getByText(tr(info, "warranty.none"))).toBeVisible();

  await page.goto(`/items/${id}/edit`);
  const date = page.locator("input[type=date]").last();
  if (!(await date.isVisible())) await page.getByText(exact(tr(info, "items.more"))).click();
  await date.fill(addDays(today(), 7));
  await page.getByRole("button", { name: exact(tr(info, "items.save")) }).click();
  await expect(page.getByRole("heading", { name: "Drill" })).toBeVisible();
  await navLink(page, info, "warranty").click();
  const soon = page.getByRole("list", { name: exact(tr(info, "warranty.soon")) }).getByRole("listitem");
  await expect(soon).toContainText(tr(info, "warranty.left.many").replace("{{n}}", "7"));
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth)).toBe(true);
  await soon.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/items/${id}$`));
});

test("a due item gives one email and one push in the person's language, and a second run gives none", async ({ page }, info) => {
  await answerPermission(page, "granted");
  const { email, hid, loc } = await home(page);
  await page.goto("/settings");
  await pushSwitch(page, info).click();
  await expect(pushSwitch(page, info)).toBeChecked();
  await page.reload();
  await expect(pushSwitch(page, info)).toBeChecked();
  await adminCreateItem(hid, loc, "Drill", { warrantyExpiresOn: addDays(today(), 7) });

  await runAlertJob(morning());
  await expect.poll(async () => (await messagesTo(email)).length).toBe(2);
  await runAlertJob(morning());
  const sent = await messagesTo(email);
  expect(sent.map((m) => m.channel).sort()).toEqual(["email", "push"]);
  const title = pick(info, "האחריות מסתיימת בקרוב: Drill", "Warranty ends soon: Drill");
  expect(sent.find((m) => m.channel === "email")).toMatchObject({ subject: title, text: expect.stringContaining(pick(info, "נותרו 7 ימים", "7 days left")) });
  expect(sent.find((m) => m.channel === "push")).toMatchObject({ title, url: `/warranty?home=${hid}` });
});

test("switched-off email is respected and signing out forgets the device", async ({ page }, info) => {
  await answerPermission(page, "granted");
  const { email, hid, loc } = await home(page);
  await page.goto("/settings");
  await emailSwitch(page, info, email).click();
  await expect.poll(async () => (await serverProfile(email)).emailEnabled).toBe(false);
  await pushSwitch(page, info).click();
  await expect.poll(() => deviceCount(email)).toBe(1);
  const tokens = await deviceTokens(email);
  await signOutViaSettings(page, info);
  expect(await deviceCount(email)).toBe(0);
  await adminCreateItem(hid, loc, "Drill", { warrantyExpiresOn: addDays(today(), 7) });
  await runAlertJob(morning());
  expect(await messagesTo(email, tokens)).toEqual([]);
});

test("a refused permission is explained and changes nothing", async ({ page }, info) => {
  await answerPermission(page, "denied");
  const { email } = await home(page);
  await page.goto("/settings");
  await pushSwitch(page, info).click();
  await expect(page.getByText(tr(info, "alerts.denied"))).toBeVisible();
  await expect(pushSwitch(page, info)).not.toBeChecked();
  expect((await serverProfile(email)).pushEnabled).toBe(false);
});

test("the installed worker includes the part that shows alerts", async ({ page }) => {
  await page.goto("/sign-in");
  await readyForOffline(page); // a part that fails to load would stop the installation
  expect(await page.evaluate(async () => (await fetch("/sw.js")).text())).toContain("/push-sw.js");
  expect(await page.evaluate(async () => (await fetch("/push-sw.js")).text())).toContain("showNotification");
});
