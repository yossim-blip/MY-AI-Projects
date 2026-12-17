import { beforeEach, expect, test, vi } from "vitest";
import type { User } from "firebase/auth";

const m = vi.hoisted(() => ({ call: vi.fn(), getDoc: vi.fn(), getDocFromCache: vi.fn() }));
vi.mock("../firebase", () => ({ db: {}, functions: {} }));
vi.mock("firebase/firestore", () => ({ doc: (_d: unknown, ...p: string[]) => p.join("/"), getDoc: m.getDoc, getDocFromCache: m.getDocFromCache, onSnapshot: vi.fn() }));
vi.mock("firebase/functions", () => ({ httpsCallable: () => m.call }));
vi.mock("../i18n", () => ({ getLocale: () => "en" }));

import { runSetup } from "./bootstrapClient";

const user = { uid: "dana", email: "dana@example.com", displayName: "Dana" } as User;
const snap = (data: unknown) => ({ exists: () => data !== null, data: () => data });

beforeEach(() => {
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
