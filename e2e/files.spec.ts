import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import {
  addMember, adminCreateItem, adminUpdateItem, createAuthUser, fileRef, householdIdOf, idTokenOf, invite, putStoredFile, readStoredFileStatus,
  seedLocation, serverItem, storedFiles, uniqueEmail,
} from "./seed";
import { PASSWORD, exact, itemRows, langOf, navLink, readyForOffline, saveNewItem, signIn, signOutViaSettings, signUpReady, tr } from "./helpers";
import { PDF_BYTES, hasExif, jpegBuffer, jpegSize, withExif } from "./images";

test.describe.configure({ timeout: 60_000 });

const photoInput = (page: Page, info: TestInfo, replace = false) => page.getByLabel(exact(tr(info, replace ? "files.photo.replace" : "files.photo.choose")));
const docInput = (page: Page, info: TestInfo) => page.getByLabel(exact(tr(info, "files.documents.choose")));
const photoImg = (page: Page, info: TestInfo, name: string) => page.getByRole("img", { name: tr(info, "files.photo.alt").replace("{{name}}", name) });
const named = (info: TestInfo, key: string, name: string) => tr(info, key).replace("{{name}}", name);
const jpegFile = (buffer: Buffer, name = "shot.jpg") => ({ name, mimeType: "image/jpeg", buffer });
const pdfFile = (name: string) => ({ name, mimeType: "application/pdf", buffer: PDF_BYTES });
const synced = (page: Page, info: TestInfo) => expect(page.getByText(tr(info, "items.pending"), { exact: true })).toBeHidden();

/** A new user with a household, one location and one item (written by the server), opened on its page. */
async function itemPage(page: Page, name: string, extra: Record<string, unknown> = {}) {
  const email = uniqueEmail("files");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Shelf");
  const id = await adminCreateItem(hid, loc, name, extra);
  await page.goto(`/items/${id}`);
  await expect(page.getByRole("heading", { name })).toBeVisible();
  return { email, hid, loc, id };
}

test("add an item, then a photo: it appears and survives a reload", async ({ page }, info) => {
  const email = uniqueEmail("ph");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  await seedLocation(hid, "Shelf");
  await page.goto("/items/new");
  await saveNewItem(page, info, "Drill");
  await synced(page, info);
  const id = page.url().split("/").pop()!;

  await photoInput(page, info).setInputFiles(jpegFile(await jpegBuffer(page, 800, 600)));
  await expect(photoImg(page, info, "Drill")).toBeVisible();
  await page.reload();
  await expect(photoImg(page, info, "Drill")).toBeVisible();
  await expect.poll(async () => (await serverItem(hid, id)).photo?.path).toBeTruthy(); // shown before the server accepted the write
  const photo = (await serverItem(hid, id)).photo;
  expect((await storedFiles(hid, id)).map((f) => f.id)).toEqual([photo.path.split("/").pop()]);
});

test("a 3000x2000 photo with EXIF orientation 6 is stored as a 1067x1600 JPEG without any EXIF data", async ({ page }, info) => {
  const { hid, id } = await itemPage(page, "Camera shot");
  const source = withExif(await jpegBuffer(page, 3000, 2000), 6);
  expect(hasExif(source), "positive control: the source carries EXIF").toBe(true);
  await photoInput(page, info).setInputFiles(jpegFile(source, "IMG_0001.JPG"));
  await expect(photoImg(page, info, "Camera shot")).toBeVisible();
  await expect.poll(async () => (await storedFiles(hid, id)).length).toBe(1);
  const [stored] = await storedFiles(hid, id);
  expect(stored!.contentType).toBe("image/jpeg");
  expect(jpegSize(stored!.bytes)).toEqual({ width: 1067, height: 1600 });
  expect(hasExif(stored!.bytes)).toBe(false);
  // The screen shows the local write first; the server has it a moment later.
  await expect.poll(async () => (await serverItem(hid, id)).photo).toMatchObject({ contentType: "image/jpeg", originalName: "IMG_0001.jpg", size: stored!.bytes.length });
});

test("a photo viewed once shows after an offline reload; one never viewed explains that a connection is needed", async ({ page, context }, info) => {
  const { hid, loc } = await itemPage(page, "Viewed");
  const unseen = await adminCreateItem(hid, loc, "Unseen");
  await putStoredFile(`households/${hid}/items/${unseen}/u1`, await jpegBuffer(page, 300, 200), "image/jpeg");
  await adminUpdateItem(hid, unseen, { photo: fileRef(hid, unseen, "u1", "u.jpg", "image/jpeg") });

  await photoInput(page, info).setInputFiles(jpegFile(await jpegBuffer(page, 400, 300)));
  await expect(photoImg(page, info, "Viewed")).toBeVisible();
  await synced(page, info);
  await readyForOffline(page);
  await expect(photoImg(page, info, "Viewed")).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(photoImg(page, info, "Viewed")).toBeVisible();
  await navLink(page, info, "items").click();
  await itemRows(page, info).getByRole("link", { name: /Unseen/ }).click();
  await expect(page.getByText(tr(info, "files.photo.offline"))).toBeVisible();
  await expect(page.getByLabel(exact(tr(info, "files.photo.replace")))).toBeDisabled();
});

test("add a PDF and an image document, open both, remove one: its file is gone from storage", async ({ page }, info) => {
  const { hid, id } = await itemPage(page, "Fridge");
  await docInput(page, info).setInputFiles(pdfFile("receipt.pdf"));
  await expect(page.getByText("receipt.pdf", { exact: true })).toBeVisible();
  await expect(docInput(page, info)).toBeEnabled();
  await docInput(page, info).setInputFiles(jpegFile(await jpegBuffer(page, 600, 400), "scan.jpg"));
  await expect(page.getByText("scan.jpg", { exact: true })).toBeVisible();
  await expect.poll(async () => (await storedFiles(hid, id)).length).toBe(2);
  const pdf = (await storedFiles(hid, id)).find((f) => f.contentType === "application/pdf")!;
  expect(pdf.bytes.equals(PDF_BYTES), "a PDF is stored byte for byte").toBe(true);

  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: named(info, "files.documents.openNamed", "scan.jpg") }).click();
  await expect(dialog.getByRole("img", { name: "scan.jpg" })).toBeVisible();
  await expect(dialog.getByRole("link", { name: tr(info, "files.documents.openNewTab") })).toHaveAttribute("href", /^blob:/);
  await dialog.getByRole("button", { name: exact(tr(info, "files.documents.close")) }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: named(info, "files.documents.openNamed", "receipt.pdf") }).click();
  await expect(dialog.getByRole("link", { name: tr(info, "files.documents.download") })).toHaveAttribute("download", "receipt.pdf");
  await dialog.getByRole("button", { name: exact(tr(info, "files.documents.close")) }).click();

  await synced(page, info);
  await page.getByRole("button", { name: named(info, "files.documents.removeNamed", "scan.jpg") }).click();
  await page.getByRole("button", { name: exact(tr(info, "files.confirm")) }).click();
  await expect(page.getByText("scan.jpg", { exact: true })).toBeHidden();
  await expect.poll(async () => (await storedFiles(hid, id)).map((f) => f.contentType)).toEqual(["application/pdf"]);
  expect((await serverItem(hid, id)).documents).toHaveLength(1);
});

test("an HTML file renamed to .jpg is refused and storage stays empty", async ({ page }, info) => {
  const { hid, id } = await itemPage(page, "Trick");
  await photoInput(page, info).setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from("<!doctype html><html><script>alert(1)</script></html>") });
  await expect(page.getByRole("alert").filter({ hasText: tr(info, "files.error.unsupported") })).toBeVisible();
  expect(await storedFiles(hid, id)).toEqual([]);
  expect((await serverItem(hid, id)).photo).toBeNull();
});

test("the connection drops during an upload: an error shows, the item is unchanged, and retrying online works", async ({ page, context }, info) => {
  const { hid, id } = await itemPage(page, "Flaky");
  const held: { abort(): Promise<void> }[] = [];
  await page.route("**/v0/b/**", (route) => { held.push(route); }); // never answered: the upload hangs
  await photoInput(page, info).setInputFiles(jpegFile(await jpegBuffer(page, 500, 400)));
  await expect(page.getByText(tr(info, "files.uploading").split("{{")[0]!.trim(), { exact: false })).toBeVisible();

  await context.setOffline(true);
  await expect(page.getByRole("alert").filter({ hasText: tr(info, "files.error.network") })).toBeVisible();
  expect((await serverItem(hid, id)).photo).toBeNull();
  expect(await storedFiles(hid, id)).toEqual([]);

  held.forEach((r) => r.abort().catch(() => {}));
  await page.unroute("**/v0/b/**");
  await context.setOffline(false);
  await expect(photoInput(page, info)).toBeEnabled();
  await photoInput(page, info).setInputFiles(jpegFile(await jpegBuffer(page, 500, 400)));
  await expect(photoImg(page, info, "Flaky")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

async function secondDevice(browser: Browser, info: TestInfo) {
  const { baseURL, viewport, locale, timezoneId, hasTouch } = info.project.use;
  return browser.newContext({ baseURL, viewport, locale, timezoneId, hasTouch });
}

test("two members add a fifth document at the same time: five remain, one sees an error, no extra file remains", async ({ page, browser }, info) => {
  const email = uniqueEmail("owner");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Shelf");
  const id = await adminCreateItem(hid, loc, "Shared item");
  const docs = [1, 2, 3, 4].map((n) => fileRef(hid, id, `d${n}`, `d${n}.pdf`, "application/pdf"));
  await Promise.all(docs.map((d) => putStoredFile(d.path, PDF_BYTES, "application/pdf")));
  await adminUpdateItem(hid, id, { documents: docs });

  const memberEmail = uniqueEmail("member");
  await addMember(hid, memberEmail, PASSWORD, langOf(info));
  const ctxB = await secondDevice(browser, info);
  const pageB = await ctxB.newPage();
  await signIn(pageB, memberEmail);
  const count = (n: number) => tr(info, "files.documents.count").replace("{{n}}", String(n)).replace("{{max}}", "5");
  for (const p of [page, pageB]) {
    await p.goto(`/items/${id}`);
    await expect(p.getByText(count(4))).toBeVisible();
  }
  // B's upload is held back, so A finishes first and B's update then exceeds the limit of five.
  await pageB.route("**/v0/b/**", async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue().catch(() => {}); });
  await Promise.all([docInput(pageB, info).setInputFiles(pdfFile("b.pdf")), docInput(page, info).setInputFiles(pdfFile("a.pdf"))]);

  await expect(page.getByText("a.pdf", { exact: true })).toBeVisible();
  await expect(pageB.getByRole("alert").filter({ hasText: tr(info, "files.error.notAdded") })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect.poll(async () => (await serverItem(hid, id)).documents.map((d: { originalName: string }) => d.originalName).sort()).toEqual(["a.pdf", "d1.pdf", "d2.pdf", "d3.pdf", "d4.pdf"]);
  await expect.poll(async () => (await storedFiles(hid, id)).length, { timeout: 15_000 }).toBe(5); // B's file was deleted again
  await ctxB.close();
});

test("replacing a photo shows the new one and removes the old file", async ({ page }, info) => {
  const { hid, id } = await itemPage(page, "Swap");
  await photoInput(page, info).setInputFiles(jpegFile(await jpegBuffer(page, 400, 300)));
  await expect(photoImg(page, info, "Swap")).toBeVisible();
  await expect.poll(async () => (await serverItem(hid, id)).photo?.path).toBeTruthy();
  const first = (await serverItem(hid, id)).photo.path as string;
  await synced(page, info);

  await photoInput(page, info, true).setInputFiles(jpegFile(await jpegBuffer(page, 300, 400), "second.jpg"));
  await expect.poll(async () => (await serverItem(hid, id)).photo.originalName).toBe("second.jpg");
  const second = (await serverItem(hid, id)).photo.path as string;
  expect(second).not.toBe(first);
  await expect.poll(async () => (await storedFiles(hid, id)).map((f) => f.id)).toEqual([second.split("/").pop()]);
  await expect(photoImg(page, info, "Swap")).toBeVisible();
});

test("a member of another household cannot read a file by its path", async ({ page }) => {
  const { hid, id } = await itemPage(page, "Private");
  const path = `households/${hid}/items/${id}/secret`;
  await putStoredFile(path, await jpegBuffer(page, 100, 100), "image/jpeg");
  const memberEmail = uniqueEmail("member");
  await addMember(hid, memberEmail, PASSWORD, "en");
  const strangerEmail = uniqueEmail("stranger");
  await createAuthUser(strangerEmail, PASSWORD);
  expect(await readStoredFileStatus(path, await idTokenOf(memberEmail, PASSWORD)), "positive control: a member reads it").toBe(200);
  expect(await readStoredFileStatus(path, await idTokenOf(strangerEmail, PASSWORD))).toBe(403);
  expect([401, 403]).toContain(await readStoredFileStatus(path, null));
});

test("after sign-out the photo cache is gone", async ({ page }, info) => {
  await itemPage(page, "Cached");
  await photoInput(page, info).setInputFiles(jpegFile(await jpegBuffer(page, 400, 300)));
  await expect(photoImg(page, info, "Cached")).toBeVisible();
  await synced(page, info);
  const cacheNames = () => page.evaluate(() => caches.keys()).catch(() => ["page is reloading"]);
  await expect.poll(cacheNames, { message: "positive control: the viewed photo is kept on the device" }).toContain("shelvx-photos");
  await signOutViaSettings(page, info);
  await expect.poll(cacheNames).not.toContain("shelvx-photos");
});

test("the item page with a photo and five long-named documents has no sideways scrolling", async ({ page }, info) => {
  const email = uniqueEmail("wide");
  await invite(email);
  await signUpReady(page, "Dana", email);
  const hid = await householdIdOf(email);
  const loc = await seedLocation(hid, "Shelf");
  const id = await adminCreateItem(hid, loc, "Wide");
  await putStoredFile(`households/${hid}/items/${id}/p`, await jpegBuffer(page, 2000, 300), "image/jpeg");
  const docs = [1, 2, 3, 4, 5].map((n) => fileRef(hid, id, `d${n}`, `${"x".repeat(180)}${n}.pdf`, "application/pdf", 5_500_000));
  await adminUpdateItem(hid, id, { photo: fileRef(hid, id, "p", "wide.jpg", "image/jpeg"), documents: docs });
  await page.goto(`/items/${id}`);
  await expect(photoImg(page, info, "Wide")).toBeVisible();
  await expect(page.getByText(`${"x".repeat(180)}5.pdf`)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
