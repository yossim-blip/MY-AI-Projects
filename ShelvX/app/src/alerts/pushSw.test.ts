import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";

/** Loads the real worker script into a stand-in worker scope. */
const source = readFileSync(resolve(process.cwd(), "public/push-sw.js"), "utf8");
type Handler = (e: unknown) => void;
let handlers: Record<string, Handler>;
const show = vi.fn(async () => {});
const openWindow = vi.fn(async () => {});
let windows: { url: string; focus: ReturnType<typeof vi.fn> }[];
async function fire(type: string, event: object) {
  let work: Promise<unknown> = Promise.resolve();
  handlers[type]!({ ...event, waitUntil: (p: Promise<unknown>) => { work = p; } });
  await work;
}
beforeEach(() => {
  handlers = {}; windows = []; show.mockClear(); openWindow.mockClear();
  new Function("self", source)({
    addEventListener: (t: string, h: Handler) => { handlers[t] = h; }, registration: { showNotification: show },
    location: { origin: "https://app.example" }, clients: { matchAll: async () => windows, openWindow },
  });
});
const click = (url: string) => fire("notificationclick", { notification: { close: vi.fn(), data: { url } } });

test("a push shows its title and text", async () => {
  await fire("push", { data: { json: () => ({ data: { title: "T", body: "B", url: "/warranty", lang: "he", dir: "rtl" } }) } });
  expect(show).toHaveBeenCalledWith("T", expect.objectContaining({ body: "B", dir: "rtl", lang: "he", data: { url: "/warranty" } }));
});
test("an unreadable push still shows something", async () => {
  await fire("push", { data: null });
  expect(show).toHaveBeenCalledWith("ShelvX", expect.anything());
});
test("a click focuses the page when it is open, and otherwise opens it without touching other windows", async () => {
  windows = [{ url: "https://app.example/items/new", focus: vi.fn() }];
  await click("/warranty");
  expect(openWindow).toHaveBeenCalledWith("https://app.example/warranty");
  expect(windows[0]!.focus).not.toHaveBeenCalled();
  windows = [{ url: "https://app.example/warranty", focus: vi.fn() }];
  openWindow.mockClear();
  await click("/warranty");
  expect(windows[0]!.focus).toHaveBeenCalled();
  expect(openWindow).not.toHaveBeenCalled();
});
test("a link to another site is not followed", async () => {
  await click("https://evil.example/x");
  expect(openWindow).toHaveBeenCalledWith("https://app.example");
});
