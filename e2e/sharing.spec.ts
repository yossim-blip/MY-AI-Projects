import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { adminCreateItem, fileRef, householdIdOf, invite, putStoredFile, seedItems, seedLocation, uidOf, uniqueEmail, addMember, adminUpdateItem, verifyEmail } from "./seed";
import { PASSWORD, exact, homeName, itemRows, langOf, readyForOffline, signIn, signUpReady, tr } from "./helpers";
import { jpegBuffer } from "./images";

async function newDevice(browser: Browser, info: TestInfo) {
  const { baseURL, viewport, locale, timezoneId, hasTouch } = info.project.use;
  return browser.newContext({ baseURL, viewport, locale, timezoneId, hasTouch });
}
const button = (page: Page, name: string) => page.getByRole("button", { name: exact(name) });
const named = (info: TestInfo, key: string, values: Record<string, string>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replace(`{{${k}}}`, v), tr(info, key));
const switcher = (page: Page, info: TestInfo) => page.getByRole("banner").getByRole("combobox", { name: tr(info, "sharing.switcher.label") });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Owner "Dana" signed in on `page`, with one item. */
async function owner(page: Page, itemName = "Shared drill") {
  const email = uniqueEmail("owner");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Shelf");
  const itemId = await adminCreateItem(hid, loc, itemName);
  return { email, hid, loc, itemId };
}
async function createLink(page: Page, info: TestInfo): Promise<string> {
  await page.goto("/household");
  await button(page, tr(info, "sharing.invites.create")).click();
  return page.getByLabel(exact(tr(info, "sharing.invites.link"))).inputValue();
}
/** What this device still holds about a household: matches in Firestore's database, sync cursors and cached photos. */
const traces = (page: Page, hid: string) => page.evaluate(async (id) => {
  const found: string[] = [];
  for (const info of (await indexedDB.databases()).filter((d) => d.name?.startsWith("firestore/"))) {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open(info.name!); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    for (const name of Array.from(db.objectStoreNames)) {
      const rows = await new Promise<unknown[]>((res) => { const r = db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
      if (name.startsWith("remoteDocuments") && rows.some((x) => JSON.stringify(x).includes(id) && JSON.stringify(x).includes("quantity"))) found.push("items");
    }
    db.close();
  }
  if (Object.keys(localStorage).some((k) => k.includes(id))) found.push("cursor");
  if ((await caches.keys()).includes("shelvx-photos") && (await (await caches.open("shelvx-photos")).keys()).some((r) => r.url.includes(id))) found.push("photo");
  return found.sort();
}, hid).catch(() => ["page is reloading"]);

test("a person who is not on the beta list joins through the link, once", async ({ page, browser }, info) => {
  await owner(page);
  const link = await createLink(page, info);
  expect(await fits(page)).toBe(true);

  const ctx = await newDevice(browser, info);
  const guest = await ctx.newPage();
  await guest.goto(link);
  await expect(guest).toHaveURL(/\/sign-up$/); // the code is gone from the address bar
  await expect(guest.getByText(tr(info, "sharing.invite.notice"))).toBeVisible();
  const email = uniqueEmail("guest");
  await guest.locator("#su-name").fill("Noa");
  await guest.locator("#su-email").fill(email);
  await guest.locator("#su-pw").fill(PASSWORD);
  await guest.locator("form button[type=submit]").click();
  await expect(button(guest, tr(info, "auth.verify.continue"))).toBeVisible();
  await verifyEmail(email);
  await guest.reload(); // the phone dropped the page meanwhile: the invitation must survive, and comes up by itself
  await expect(guest.getByText(named(info, "sharing.invite.body", { inviter: "Dana", household: homeName(info) }))).toBeVisible();
  expect(await fits(guest)).toBe(true);
  await button(guest, tr(info, "sharing.invite.accept")).click();
  await expect(itemRows(guest, info).filter({ hasText: "Shared drill" })).toBeVisible();
  await expect(switcher(guest, info).locator("option")).toHaveText([homeName(info), `${homeName(info)} (Dana)`]); // told apart although both have the default name
  await expect(page.getByRole("list", { name: exact(tr(info, "sharing.page.members")) }).getByText("Noa")).toBeVisible();

  // The same link again: the member is told so, and somebody else is refused.
  await guest.goto(link);
  await expect(guest.getByText(named(info, "sharing.invite.member", { household: homeName(info) }))).toBeVisible();
  await button(guest, tr(info, "sharing.invite.notNow")).click();
  await expect(itemRows(guest, info)).toHaveCount(1);
  const ctx3 = await newDevice(browser, info);
  const third = await ctx3.newPage();
  await owner(third, "Other item");
  await third.goto(link);
  await expect(third.getByRole("alert")).toHaveText(tr(info, "sharing.invite.used"));
  await button(third, tr(info, "sharing.invite.continue")).click();
  await expect(itemRows(third, info).filter({ hasText: "Other item" })).toBeVisible();
  await ctx.close(); await ctx3.close();
});

/** A member signed in on a second device, looking at a photo of the household's item. */
async function memberOnPhoto(page: Page, browser: Browser, info: TestInfo) {
  const home = await owner(page);
  await putStoredFile(`households/${home.hid}/items/${home.itemId}/p`, await jpegBuffer(page, 200, 200), "image/jpeg");
  await adminUpdateItem(home.hid, home.itemId, { photo: fileRef(home.hid, home.itemId, "p", "p.jpg", "image/jpeg") });
  const email = uniqueEmail("member");
  await addMember(home.hid, email, PASSWORD, langOf(info));
  const ctx = await newDevice(browser, info);
  const member = await ctx.newPage();
  await signIn(member, email);
  await itemRows(member, info).getByRole("link").first().click();
  await expect(member.getByRole("main").getByRole("img")).toBeVisible();
  await expect.poll(() => traces(member, home.hid), { message: "positive control: the household is on the device" }).toEqual(["cursor", "items", "photo"]);
  return { ...home, ctx, member, memberEmail: email };
}
async function removeFromUi(page: Page, info: TestInfo) {
  await page.goto("/household");
  await button(page, named(info, "sharing.page.removeNamed", { name: "Member" })).click();
  await button(page, tr(info, "sharing.page.remove")).click();
  await expect(page.getByText(named(info, "sharing.page.done.removed", { name: "Member" }))).toBeVisible();
}

test("a member removed while the app is open lands in a household of their own and nothing stays on the device", async ({ page, browser }, info) => {
  const { hid, ctx, member } = await memberOnPhoto(page, browser, info);
  await removeFromUi(page, info);
  await expect(member).toHaveURL(/\/items$/, { timeout: 20_000 });
  await expect(member.getByRole("banner")).toContainText(homeName(info));
  await expect(member.getByText("Shared drill")).toHaveCount(0);
  await expect.poll(() => traces(member, hid), { timeout: 20_000 }).toEqual([]);
  await ctx.close();
});

test("with two tabs open, both leave the lost household", async ({ page, browser }, info) => {
  const { hid, ctx, member } = await memberOnPhoto(page, browser, info);
  const second = await ctx.newPage();
  await second.goto("/items");
  await expect(itemRows(second, info)).toHaveCount(1);
  await removeFromUi(page, info);
  for (const tab of [member, second]) {
    await expect(tab.getByRole("banner")).toContainText(homeName(info), { timeout: 20_000 });
    await expect(tab.getByText("Shared drill")).toHaveCount(0);
    await expect(tab.getByRole("heading", { name: tr(info, "empty.items.title") })).toBeVisible({ timeout: 20_000 });
  }
  await expect.poll(() => traces(member, hid), { timeout: 20_000 }).toEqual([]);
  await ctx.close();
});

test("a member removed while the app was closed: the next start cleans the device", async ({ page, browser }, info) => {
  const { hid, ctx, member, memberEmail } = await memberOnPhoto(page, browser, info);
  await member.close();
  await removeFromUi(page, info);
  const again = await ctx.newPage();
  await again.goto("/items");
  await expect.poll(() => traces(again, hid), { timeout: 20_000 }).toEqual([]);
  await expect(again.getByRole("banner")).toContainText(homeName(info));
  expect(await householdIdOf(memberEmail)).not.toBe(hid);
  await ctx.close();
});

test("an owner hands over and then leaves", async ({ page }, info) => {
  const { hid } = await owner(page);
  const memberEmail = uniqueEmail("member");
  await addMember(hid, memberEmail, PASSWORD, langOf(info));
  await page.goto("/household");
  await expect(page.getByText(tr(info, "sharing.page.leaveOwner"))).toBeVisible();
  await button(page, named(info, "sharing.page.transferNamed", { name: "Member" })).click();
  expect(await fits(page)).toBe(true);
  await button(page, tr(info, "sharing.page.transfer")).click();
  await expect(page.getByText(named(info, "sharing.page.done.transferred", { name: "Member" }))).toBeVisible();
  await expect(button(page, tr(info, "sharing.invites.create"))).toHaveCount(0);
  const leave = button(page, tr(info, "sharing.page.leave"));
  await leave.click();
  await leave.click(); // the confirmation's button has the same name
  await expect(page).toHaveURL(/\/items$/, { timeout: 20_000 });
  await expect.poll(() => traces(page, hid), { timeout: 20_000 }).toEqual([]);
  await expect(page.getByText("Shared drill")).toHaveCount(0);
});

test("switching households shows each one's items, and coming back reads only changes", async ({ page, browser }, info) => {
  const first = await owner(page, "Home item");
  await seedItems(first.hid, 30, first.loc);
  await expect(itemRows(page, info)).toHaveCount(31);
  const ctx = await newDevice(browser, info);
  const other = await ctx.newPage();
  await owner(other, "Cabin item");
  const link = await createLink(other, info);
  await page.goto(link);
  await button(page, tr(info, "sharing.invite.accept")).click();
  await expect(itemRows(page, info).filter({ hasText: "Cabin item" })).toBeVisible();
  await expect(itemRows(page, info)).toHaveCount(1);

  await page.reload();
  await expect(itemRows(page, info)).toHaveCount(1);
  await switcher(page, info).selectOption(first.hid);
  await expect(itemRows(page, info)).toHaveCount(31);
  const stats = () => page.evaluate(() => (window as unknown as { __shelvxSync: { fullSyncs: number; serverDocs: number } }).__shelvxSync);
  expect((await stats()).fullSyncs).toBe(0);
  expect((await stats()).serverDocs).toBeLessThanOrEqual(6);
  expect(await uidOf(first.email)).not.toBeNull();
  await ctx.close();
});

test("offline, members, invitations and switching are disabled with the reason", async ({ page, context }, info) => {
  await owner(page);
  await readyForOffline(page);
  await page.goto("/household");
  await expect(button(page, tr(info, "sharing.invites.create"))).toBeEnabled();
  await context.setOffline(true);
  await expect(page.getByText(tr(info, "sharing.page.offline"))).toBeVisible();
  await expect(button(page, tr(info, "sharing.invites.create"))).toBeDisabled();
});
