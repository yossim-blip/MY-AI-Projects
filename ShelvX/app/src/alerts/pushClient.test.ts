import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({ setDoc: vi.fn(), updateDoc: vi.fn(), deleteDoc: vi.fn(), getDocs: vi.fn() }));
vi.mock("../firebase", () => ({ db: {}, firebaseApp: {} }));
vi.mock("firebase/firestore", () => ({
  doc: (_d: unknown, ...p: string[]) => p.join("/"), collection: (_d: unknown, p: string) => p, serverTimestamp: () => "now",
  setDoc: m.setDoc, updateDoc: m.updateDoc, deleteDoc: m.deleteDoc, getDocs: m.getDocs,
}));
import { disablePush, dropForeignPush, enablePush, isPushOnHere, pushSupport, refreshPush, unsubscribeDevice } from "./pushClient";

const unsubscribe = vi.fn(async () => true);
const closeShown = vi.fn();
/** A browser with push, and the answer it gives when asked for permission. */
function browser(permission: NotificationPermission = "default", answer: NotificationPermission = "granted") {
  const n = { permission, requestPermission: vi.fn(async () => { n.permission = answer; return answer; }) };
  vi.stubGlobal("Notification", n);
  vi.stubGlobal("PushManager", class {});
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ getNotifications: async () => [{ close: closeShown }], pushManager: { getSubscription: async () => ({ unsubscribe }) } }) } });
  return n;
}
const ua = (v: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(v);

beforeEach(() => {
  localStorage.clear(); unsubscribe.mockClear(); closeShown.mockClear();
  for (const f of Object.values(m)) f.mockReset().mockResolvedValue(undefined);
  m.getDocs.mockResolvedValue({ empty: true });
  vi.stubEnv("VITE_USE_EMULATORS", "true");
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.unstubAllEnvs(); delete (navigator as { serviceWorker?: unknown }).serviceWorker; });

describe("what this browser can do", () => {
  test("ready, blocked, or without push", () => {
    expect(pushSupport()).toBe("unsupported");
    browser(); expect(pushSupport()).toBe("ready");
    browser("denied"); expect(pushSupport()).toBe("denied");
  });
  test("an iPhone tab has to be installed first; the installed app is ready", () => {
    ua("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    expect(pushSupport()).toBe("needs_install");
    browser();
    expect(pushSupport()).toBe("ready");
  });
});

test("turning on asks for permission, stores the device and then the choice", async () => {
  browser();
  expect(await enablePush("u1")).toBe("on");
  const [path, data] = m.setDoc.mock.lastCall!;
  expect(path).toMatch(/^users\/u1\/devices\/.+/);
  expect(data).toEqual({ fcmToken: expect.stringMatching(/^local-/), lastSeenAt: "now" });
  expect(m.updateDoc).toHaveBeenCalledWith("users/u1", { pushEnabled: true });
  expect(isPushOnHere("u1")).toBe(true);
  expect(isPushOnHere("u2")).toBe(false);
});
test.each([["denied", "denied"], ["default", "dismissed"]] as const)("permission %s changes nothing", async (answer, result) => {
  browser("default", answer);
  expect(await enablePush("u1")).toBe(result);
  expect(m.setDoc).not.toHaveBeenCalled();
  expect(isPushOnHere("u1")).toBe(false);
});
test("a failed save leaves the switch off", async () => {
  browser();
  m.setDoc.mockRejectedValue(new Error("offline"));
  await expect(enablePush("u1")).rejects.toThrow();
  expect(isPushOnHere("u1")).toBe(false);
});
test("when the last step fails everything is undone, so the server keeps no device the switch does not show", async () => {
  browser();
  m.updateDoc.mockRejectedValue(new Error("x"));
  await expect(enablePush("u1")).rejects.toThrow();
  expect(m.deleteDoc).toHaveBeenCalledWith(m.setDoc.mock.lastCall![0]);
  expect(unsubscribe).toHaveBeenCalled();
  expect(isPushOnHere("u1")).toBe(false);
});
test("a server that does not answer ends in an error instead of waiting for ever", async () => {
  browser();
  m.setDoc.mockReturnValue(new Promise(() => {}));
  vi.useFakeTimers();
  const result = expect(enablePush("u1")).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(10_100);
  await result;
  m.setDoc.mockResolvedValue(undefined);
  await enablePush("u1");
  m.deleteDoc.mockReturnValue(new Promise(() => {}));
  const off = disablePush("u1");
  await vi.advanceTimersByTimeAsync(10_100);
  await off; // off on this device at once; the server hears later
  vi.useRealTimers();
  expect(isPushOnHere("u1")).toBe(false);
});
describe("a session that ended without the sign-out button", () => {
  test.each([[null], ["u2"]])("next is %s: the previous person's subscription ends and shown alerts close", async (next) => {
    browser(); await enablePush("u1");
    await dropForeignPush(next);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(closeShown).toHaveBeenCalledTimes(1);
    expect(isPushOnHere("u1")).toBe(false);
  });
  test("the same person keeps it", async () => {
    browser(); await enablePush("u1");
    await dropForeignPush("u1");
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(isPushOnHere("u1")).toBe(true);
  });
});
test("turning off forgets this device; the account's choice ends with the last device", async () => {
  browser();
  await enablePush("u1"); m.updateDoc.mockClear();
  m.getDocs.mockResolvedValueOnce({ empty: false });
  await disablePush("u1");
  expect(m.deleteDoc).toHaveBeenCalledTimes(1);
  expect(unsubscribe).toHaveBeenCalled();
  expect(m.updateDoc).not.toHaveBeenCalled();
  expect(isPushOnHere("u1")).toBe(false);
  await enablePush("u1"); m.updateDoc.mockClear();
  await disablePush("u1");
  expect(m.updateDoc).toHaveBeenCalledWith("users/u1", { pushEnabled: false });
});
describe("sign-out", () => {
  test("removes the device and its subscription", async () => {
    browser(); await enablePush("u1");
    await unsubscribeDevice("u1");
    expect(m.deleteDoc).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(isPushOnHere("u1")).toBe(false);
  });
  test("with no connection it still ends the subscription and does not wait for the server", async () => {
    browser(); await enablePush("u1");
    m.deleteDoc.mockReturnValue(new Promise(() => {}));
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await unsubscribeDevice("u1");
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
  test("online with a silent server it gives up after two seconds", async () => {
    browser(); await enablePush("u1");
    m.deleteDoc.mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers();
    const done = unsubscribeDevice("u1");
    await vi.advanceTimersByTimeAsync(2_100);
    await done;
    vi.useRealTimers();
  });
  test("a subscription without a record here is ended too", async () => {
    browser();
    await unsubscribeDevice("u1");
    expect(m.deleteDoc).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
describe("at start", () => {
  test("the device is confirmed at most once a day", async () => {
    browser(); await enablePush("u1"); m.setDoc.mockClear();
    await refreshPush("u1");
    expect(m.setDoc).not.toHaveBeenCalled();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 86_400_001);
    await refreshPush("u1");
    expect(m.setDoc).toHaveBeenCalledTimes(1);
  });
  test("a permission taken back in the browser turns the device off", async () => {
    const n = browser(); await enablePush("u1");
    n.permission = "denied";
    await refreshPush("u1");
    expect(isPushOnHere("u1")).toBe(false);
    expect(m.deleteDoc).toHaveBeenCalled();
  });
});
