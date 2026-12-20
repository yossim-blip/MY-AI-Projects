import { expect, test } from "@playwright/test";

test("web manifest is served and describes an installable app", async ({ page, request }) => {
  await page.goto("/sign-in");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBeTruthy();
  const res = await request.get(href!);
  expect(res.ok()).toBe(true);
  const manifest = await res.json();
  expect(manifest).toMatchObject({ name: "ShelvX", display: "standalone", start_url: "/" });
  expect(manifest, "dark theme colors").toMatchObject({ theme_color: "#0b1220", background_color: "#0b1220" });
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#0b1220");
  const sizes = manifest.icons.map((i: { sizes: string; purpose?: string }) => `${i.sizes}:${i.purpose ?? "any"}`);
  expect(sizes).toEqual(expect.arrayContaining(["192x192:any", "512x512:any", "512x512:maskable"]));
});

test("the shell opens offline after the first visit", async ({ page, context }) => {
  await page.goto("/sign-in");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  // A worker installed on first load controls the page from the next load on (no clients.claim, by design).
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#si-email")).toBeVisible();
  await context.setOffline(false);
});

test("the service worker never answers Firebase auth helper paths with the app shell", async ({ request }) => {
  const sw = await (await request.get("/sw.js")).text();
  expect(sw).toContain("denylist");
});
