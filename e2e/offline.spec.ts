import { expect, test, type Browser, type TestInfo } from "@playwright/test";
import { addMember, adminCreateItem, adminDeleteLocation, householdIdOf, invite, seedLocation, serverItems, uniqueEmail } from "./seed";
import { PASSWORD, exact, itemRows, langOf, navLink, readyForOffline, saveNewItem, signIn, signUpReady, tr } from "./helpers";

const pendingText = (info: TestInfo, n: number) => tr(info, n === 1 ? "sync.pendingOne" : "sync.pending").replace("{{n}}", String(n));

test("offline: reload, search, add one item and edit another; online: everything syncs", async ({ page, context }, info) => {
  const email = uniqueEmail("off");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Shelf");
  const beta = await adminCreateItem(hid, loc, "Beta");
  await adminCreateItem(hid, loc, "Alpha");
  await readyForOffline(page);
  await expect(itemRows(page, info)).toHaveCount(2);

  await context.setOffline(true);
  await page.reload();
  await expect(itemRows(page, info)).toHaveCount(2);
  await expect(page.getByText(tr(info, "sync.offline"))).toBeVisible();
  await page.getByLabel(tr(info, "items.search")).fill("alp");
  await expect(itemRows(page, info)).toHaveCount(1);
  await page.getByLabel(tr(info, "items.search")).fill("");

  await page.getByRole("link", { name: exact(tr(info, "items.add")) }).click();
  await saveNewItem(page, info, "Offline item");
  await expect(page.getByText(tr(info, "items.pending"), { exact: true })).toBeVisible();

  await navLink(page, info, "items").click();
  await itemRows(page, info).getByRole("link", { name: /Beta/ }).click();
  await page.getByRole("link", { name: exact(tr(info, "items.edit")) }).click();
  await page.getByLabel(exact(tr(info, "items.field.quantity"))).fill("5");
  await page.getByRole("button", { name: exact(tr(info, "items.save")) }).click();
  await expect(page.getByRole("heading", { name: "Beta" })).toBeVisible();
  await expect(page.getByText(pendingText(info, 2))).toBeVisible();

  await context.setOffline(false);
  await expect.poll(async () => {
    const items = Object.values(await serverItems(hid));
    return [items.some((i) => i.name === "Offline item"), (await serverItems(hid))[beta]?.quantity];
  }, { timeout: 20_000 }).toEqual([true, 5]);
  await expect(page.getByText(pendingText(info, 2))).toBeHidden();
  await expect(page.getByText(tr(info, "sync.offline"))).toBeHidden();
});

test("an offline edit of an item whose location was deleted meanwhile ends up under No location", async ({ page, context }, info) => {
  const email = uniqueEmail("orphan");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Shelf");
  const gadget = await adminCreateItem(hid, loc, "Gadget");
  await readyForOffline(page);
  await expect(itemRows(page, info)).toHaveCount(1);

  await context.setOffline(true);
  await itemRows(page, info).getByRole("link", { name: /Gadget/ }).click();
  await page.getByRole("link", { name: exact(tr(info, "items.edit")) }).click();
  await page.getByLabel(exact(tr(info, "items.field.quantity"))).fill("4");
  await page.getByRole("button", { name: exact(tr(info, "items.save")) }).click();
  await expect(page.getByText(tr(info, "items.pending"), { exact: true })).toBeVisible();
  await adminDeleteLocation(hid, loc); // someone else deletes the location meanwhile

  await context.setOffline(false);
  await expect.poll(async () => (await serverItems(hid))[gadget]?.quantity, { timeout: 20_000 }).toBe(4);
  await expect(page.getByText(tr(info, "locations.unplaced"))).toBeVisible({ timeout: 20_000 }); // shown under "No location"
  await navLink(page, info, "locations").click();
  await expect(page.getByRole("link", { name: new RegExp(tr(info, "locations.unplaced")) })).toBeVisible();
});

async function secondDevice(browser: Browser, info: TestInfo) {
  const { baseURL, viewport, locale, timezoneId, hasTouch } = info.project.use;
  return browser.newContext({ baseURL, viewport, locale, timezoneId, hasTouch });
}

test("two household members edit different fields of one item, one offline: both changes survive", async ({ page, context, browser }, info) => {
  const email = uniqueEmail("owner");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Shelf");
  const shared = await adminCreateItem(hid, loc, "Shared item");
  const memberEmail = uniqueEmail("member");
  await addMember(hid, memberEmail, PASSWORD, langOf(info));
  await readyForOffline(page);
  await expect(itemRows(page, info)).toHaveCount(1);

  const ctxB = await secondDevice(browser, info);
  const pageB = await ctxB.newPage();
  await signIn(pageB, memberEmail);
  await expect(itemRows(pageB, info)).toHaveCount(1);

  await context.setOffline(true);
  await itemRows(page, info).getByRole("link", { name: /Shared item/ }).click();
  await page.getByRole("link", { name: exact(tr(info, "items.edit")) }).click();
  await page.getByLabel(exact(tr(info, "items.field.quantity"))).fill("3");
  await page.getByRole("button", { name: exact(tr(info, "items.save")) }).click();
  await expect(page.getByText(tr(info, "items.pending"), { exact: true })).toBeVisible();

  await itemRows(pageB, info).getByRole("link", { name: /Shared item/ }).click();
  await pageB.getByRole("link", { name: exact(tr(info, "items.edit")) }).click();
  await pageB.getByText(exact(tr(info, "items.more"))).click();
  await pageB.getByLabel(exact(tr(info, "items.field.brand"))).fill("Acme");
  await pageB.getByRole("button", { name: exact(tr(info, "items.save")) }).click();
  await expect.poll(async () => (await serverItems(hid))[shared]?.brand).toBe("Acme");

  await context.setOffline(false);
  await expect.poll(async () => {
    const i = (await serverItems(hid))[shared];
    return [i?.quantity, i?.brand];
  }, { timeout: 20_000 }).toEqual([3, "Acme"]);
  await expect(page.getByText("Acme")).toBeVisible(); // the offline device received the other member's change
  await ctxB.close();
});

/** Whether any Firestore IndexedDB database of this origin still contains the text. */
async function deviceHolds(page: import("@playwright/test").Page, text: string): Promise<boolean> {
  return page.evaluate(async (needle) => {
    const dbs = (await indexedDB.databases()).filter((d) => d.name?.startsWith("firestore/"));
    for (const d of dbs) {
      const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open(d.name!); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      for (const store of Array.from(db.objectStoreNames)) {
        const all = await new Promise<unknown[]>((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        if (JSON.stringify(all).includes(needle)) { db.close(); return true; }
      }
      db.close();
    }
    return false;
  }, text);
}

test("sign out wipes the device: the next user finds none of the previous data", async ({ page }, info) => {
  const first = uniqueEmail("first");
  await invite(first);
  await signUpReady(page, "Dana", first);
  const hid = await householdIdOf(first);
  const loc = await seedLocation(hid, "Vault");
  await adminCreateItem(hid, loc, "Secret-Marker-Item");
  await page.goto("/items");
  await expect(itemRows(page, info)).toHaveCount(1);
  expect(await deviceHolds(page, "Secret-Marker-Item"), "positive control: the data is on the device").toBe(true);

  await page.goto("/settings");
  await page.getByRole("button", { name: tr(info, "auth.signOut") }).click();
  await expect(page.locator("#si-email")).toBeVisible();
  // The sign-in page shows as soon as Auth signs out; the wipe and reload finish a moment later.
  const leftovers = async () => {
    try {
      return [
        ...(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("shelvx.sync.") || k.startsWith("shelvx.user.")))),
        ...((await deviceHolds(page, "Secret-Marker-Item")) ? ["indexeddb"] : []),
      ];
    } catch { return ["page is reloading"]; }
  };
  await expect.poll(leftovers).toEqual([]);

  const second = uniqueEmail("second");
  await invite(second);
  await signUpReady(page, "Eve", second);
  await expect(page).toHaveURL(/\/items$/);
  await expect(page.getByText("Secret-Marker-Item")).toHaveCount(0);
  await expect(page.getByText(tr(info, "empty.items.title"))).toBeVisible();
  expect(await deviceHolds(page, "Secret-Marker-Item")).toBe(false);
});

test("signing out with unsynced changes warns first; Stay keeps the session and the change", async ({ page, context }, info) => {
  const email = uniqueEmail("warn");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  await seedLocation(hid, "Shelf");
  await readyForOffline(page);
  await navLink(page, info, "locations").click();
  await expect(page.getByRole("link", { name: /Shelf/ }).first()).toBeVisible(); // the location reached the device
  await navLink(page, info, "items").click();
  await context.setOffline(true);
  await page.reload();
  await page.getByRole("link", { name: exact(tr(info, "items.add")) }).click();
  await saveNewItem(page, info, "Unsynced item");

  await navLink(page, info, "settings").click();
  await page.getByRole("button", { name: tr(info, "auth.signOut") }).click();
  await expect(page.getByRole("alert")).toContainText(tr(info, "settings.signOutWarning"));
  await page.getByRole("button", { name: exact(tr(info, "settings.stay")) }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);

  await context.setOffline(false);
  await expect.poll(async () => Object.values(await serverItems(hid)).some((i) => i.name === "Unsynced item"), { timeout: 20_000 }).toBe(true);
});
