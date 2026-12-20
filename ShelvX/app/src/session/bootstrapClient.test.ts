import { beforeEach, describe, expect, test, vi } from "vitest";
import type { User } from "firebase/auth";

const m = vi.hoisted(() => ({ call: vi.fn(), getDoc: vi.fn(), getDocFromCache: vi.fn(), getDocFromServer: vi.fn() }));
vi.mock("../firebase", () => ({ db: {}, functions: {} }));
vi.mock("firebase/firestore", () => ({ doc: (_d: unknown, ...p: string[]) => p.join("/"), getDoc: m.getDoc, getDocFromCache: m.getDocFromCache, getDocFromServer: m.getDocFromServer, onSnapshot: vi.fn() }));
vi.mock("firebase/functions", () => ({ httpsCallable: () => m.call }));
vi.mock("../i18n", () => ({ getLocale: () => "en" }));

import { runSetup } from "./bootstrapClient";

const user = { uid: "dana", email: "dana@example.com", displayName: "Dana" } as User;
const snap = (data: unknown) => ({ exists: () => data !== null, data: () => data });

beforeEach(() => {
  localStorage.clear();
  m.call.mockReset(); m.getDoc.mockReset();
  m.getDocFromCache.mockReset().mockRejectedValue(new Error("not cached"));
});

test("a cached profile and household open without any server read", async () => {
  m.getDocFromCache
    .mockResolvedValueOnce(snap({ activeHouseholdId: "h1", locale: "en" }))
    .mockResolvedValueOnce(snap({ name: "My home" }));
  expect((await runSetup(user)).status).toBe("ready");
  expect(m.getDoc).not.toHaveBeenCalled();
  expect(m.call).not.toHaveBeenCalled();
});

test("an existing profile is loaded without calling the callable", async () => {
  m.getDoc
    .mockResolvedValueOnce(snap({ activeHouseholdId: "h1", locale: "en" }))
    .mockResolvedValueOnce(snap({ name: "My home" }));
  const out = await runSetup(user);
  expect(out.status).toBe("ready");
  expect(m.call).not.toHaveBeenCalled();
});

test("a missing profile triggers the callable, then loads the data", async () => {
  m.getDoc
    .mockResolvedValueOnce(snap(null))
    .mockResolvedValueOnce(snap({ activeHouseholdId: "h1", locale: "en" }))
    .mockResolvedValueOnce(snap({ name: "My home" }));
  m.call.mockResolvedValue({ data: { status: "ready", activeHouseholdId: "h1" } });
  expect((await runSetup(user)).status).toBe("ready");
  expect(m.call).toHaveBeenCalledTimes(1);
});

test("verify_email and not_invited results are passed through", async () => {
  m.getDoc.mockResolvedValue(snap(null));
  m.call.mockResolvedValueOnce({ data: { status: "verify_email" } });
  expect((await runSetup(user)).status).toBe("verify_email");
  m.call.mockResolvedValueOnce({ data: { status: "not_invited" } });
  expect((await runSetup(user)).status).toBe("not_invited");
});

test("a cached profile that points to a household this person left is replaced by the server's profile", async () => {
  m.getDocFromCache.mockResolvedValueOnce(snap({ activeHouseholdId: "left", locale: "en" })).mockRejectedValue(new Error("not cached"));
  m.getDoc
    .mockRejectedValueOnce(new Error("permission-denied"))
    .mockResolvedValueOnce(snap({ activeHouseholdId: "h2", locale: "en" }))
    .mockResolvedValueOnce(snap({ name: "Own home" }));
  expect(await runSetup(user)).toMatchObject({ status: "ready", profile: { activeHouseholdId: "h2" }, household: { name: "Own home" } });
});
test("a household first reported as missing (several tabs starting on an empty cache) is asked for again", async () => {
  m.getDoc.mockResolvedValueOnce(snap({ activeHouseholdId: "h1", locale: "en" })).mockResolvedValueOnce(snap(null));
  m.getDocFromServer.mockReset().mockResolvedValueOnce(snap(null)).mockResolvedValueOnce(snap({ name: "My home" }));
  expect(await runSetup(user)).toMatchObject({ status: "ready", household: { name: "My home" } });
});
test("the failure is reported when the server has the same household", async () => {
  m.getDoc.mockResolvedValueOnce(snap({ activeHouseholdId: "h1", locale: "en" })).mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(snap({ activeHouseholdId: "h1", locale: "en" }));
  await expect(runSetup(user)).rejects.toThrow("offline");
});

describe("with an invitation waiting on this device", () => {
  beforeEach(() => { localStorage.setItem("shelvx.invite", "code"); m.getDoc.mockResolvedValue(snap(null)); });
  test("a new person sees it before the beta list is checked, once the email is verified", async () => {
    expect((await runSetup({ ...user, emailVerified: true } as User)).status).toBe("invited");
    expect((await runSetup({ ...user, emailVerified: false } as User)).status).toBe("verify_email");
    expect(m.call).not.toHaveBeenCalled();
  });
});
