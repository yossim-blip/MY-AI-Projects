import { beforeEach, expect, test, vi } from "vitest";
import type { User } from "firebase/auth";

const m = vi.hoisted(() => ({ cache: new Map<string, unknown>(), server: new Map<string, unknown>(), online: true, call: vi.fn() }));
vi.mock("../firebase", () => ({ db: {}, functions: {} }));
vi.mock("firebase/firestore", () => {
  const snap = (v: unknown) => ({ exists: () => v !== undefined, data: () => v });
  const fromServer = async (p: string) => { if (!m.online) throw new Error("offline"); return snap(m.server.get(p)); };
  return {
    doc: (_d: unknown, ...p: string[]) => p.join("/"), onSnapshot: vi.fn(), getDoc: fromServer, getDocFromServer: fromServer,
    getDocFromCache: async (p: string) => { if (!m.cache.has(p)) throw new Error("not cached"); return snap(m.cache.get(p)); },
  };
});
vi.mock("firebase/functions", () => ({ httpsCallable: () => m.call }));
vi.mock("../i18n", () => ({ getLocale: () => "en" }));
import { runSetup } from "./bootstrapClient";

const user = { uid: "u1", email: "a@b.c", emailVerified: true } as User;
const waiting = { activeHouseholdId: "h1", locale: "en", deletionRequestedAt: {} };
const open = { activeHouseholdId: "h1", locale: "en" };
beforeEach(() => { m.cache.clear(); m.server.clear(); m.online = true; m.call.mockReset(); });

test("an account that waits for deletion does not open, and its household is not asked for", async () => {
  m.server.set("users/u1", waiting);
  expect(await runSetup(user)).toEqual({ status: "deletion_pending" });
});
test("a cached request that was cancelled elsewhere opens; with no connection it stays closed", async () => {
  m.cache.set("users/u1", waiting);
  m.server.set("users/u1", open); m.server.set("households/h1", { name: "H" });
  expect(await runSetup(user)).toMatchObject({ status: "ready", profile: open });
  m.online = false;
  expect(await runSetup(user)).toEqual({ status: "deletion_pending" });
});
test("savings mode is passed on", async () => {
  m.call.mockResolvedValue({ data: { status: "paused" } });
  expect(await runSetup(user)).toEqual({ status: "paused" });
});
