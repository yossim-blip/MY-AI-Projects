import { act, cleanup, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  next: (_s: unknown) => {}, pending: vi.fn(), replace: vi.fn(), getDoc: vi.fn(), hasPending: vi.fn(), hid: "h1", owner: "u1",
}));
vi.mock("../firebase", () => ({ db: {}, functions: {}, auth: {} }));
vi.mock("firebase/functions", () => ({ httpsCallable: vi.fn() }));
vi.mock("firebase/firestore", () => ({
  collectionGroup: vi.fn(), query: vi.fn(), where: vi.fn(), collection: vi.fn(), updateDoc: vi.fn(),
  doc: (_d: unknown, p: string) => p, getDoc: m.getDoc,
  onSnapshot: (_q: unknown, _o: unknown, cb: (s: unknown) => void) => { m.next = cb; return () => {}; },
  waitForPendingWrites: m.pending,
}));
vi.mock("../inventory/localData", () => ({ hasPendingChanges: m.hasPending }));
vi.mock("../session/SessionProvider", () => ({
  useSession: () => ({ session: { status: "ready", uid: "u1", profile: { activeHouseholdId: m.hid }, household: { name: "Active", ownerUid: m.owner } } }),
}));
import { WIPE_FLAG } from "../inventory/bootWipe";
import { HouseholdsProvider, useHouseholds } from "./HouseholdsProvider";

const Show = () => <ul>{useHouseholds().map((h) => <li key={h.id}>{h.id}:{h.name}</li>)}</ul>;
const snap = (ids: string[], fromCache = false) => ({
  metadata: { fromCache }, docs: ids.map((id) => ({ ref: { parent: { parent: { id } } } })),
});
const cursor = (hid: string) => localStorage.setItem(`shelvx.sync.u1.${hid}.items`, "{}");
const list = () => screen.queryAllByRole("listitem").map((li) => li.textContent);

beforeEach(() => {
  localStorage.clear();
  for (const f of [m.pending, m.replace, m.getDoc, m.hasPending]) f.mockReset().mockResolvedValue(undefined);
  m.owner = "u1";
  const docs: Record<string, Record<string, string>> = {
    "households/h2": { name: "My home", ownerUid: "u1" }, "households/h3": { name: "My home", ownerUid: "dana" },
    "households/h3/members/dana": { displayName: "Dana" }, "households/h1/members/alice": { displayName: "Alice" },
  };
  m.getDoc.mockImplementation(async (p: string) => ({ get: (f: string) => docs[p]?.[f] }));
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, replace: m.replace } });
  render(<HouseholdsProvider><Show /></HouseholdsProvider>);
});

test("lists the person's households; the open one is named without a read", async () => {
  expect(list()).toEqual(["h1:Active"]);
  await act(async () => m.next(snap(["h1", "h2"])));
  expect(list()).toEqual(["h1:Active", "h2:My home"]);
  expect(m.getDoc).toHaveBeenCalledTimes(1);
});
test("losing a household with data on this device wipes it after waiting writes reached the server", async () => {
  cursor("h1"); cursor("gone");
  let settle: () => void = () => {};
  m.pending.mockReturnValueOnce(new Promise<void>((r) => { settle = r; }));
  await act(async () => m.next(snap(["h1"])));
  expect(localStorage.getItem(WIPE_FLAG)).toBeNull();
  await act(async () => m.next(snap(["h1"]))); // a second snapshot meanwhile must not start a second wipe
  await act(async () => settle());
  expect(localStorage.getItem(WIPE_FLAG)).toBe("1"); // carried out at the next start, see bootWipe.ts
  expect(m.replace).toHaveBeenCalledTimes(1);
  expect(m.replace).toHaveBeenCalledWith("/");
});
test("someone else's household carries its owner's name, so two called My home can be told apart", async () => {
  await act(async () => m.next(snap(["h2", "h3"])));
  expect(list()).toContain("h2:My home");
  expect(list()).toContain("h3:My home (Dana)");
});
test("an edit made while the wipe was waiting is sent before the wipe", async () => {
  cursor("gone");
  let settleSecond: () => void = () => {};
  m.hasPending.mockResolvedValueOnce(true).mockResolvedValue(false);
  m.pending.mockResolvedValueOnce(undefined).mockReturnValueOnce(new Promise<void>((r) => { settleSecond = r; }));
  await act(async () => m.next(snap(["h1"])));
  expect(m.pending).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(WIPE_FLAG)).toBeNull();
  await act(async () => settleSecond());
  expect(localStorage.getItem(WIPE_FLAG)).toBe("1"); // carried out at the next start, see bootWipe.ts
});
test("the other tabs are told to start again; a tab whose database was closed under it starts again too", async () => {
  cursor("gone");
  await act(async () => m.next(snap(["h1"])));
  expect(localStorage.getItem("shelvx.restart")).not.toBeNull();
  m.replace.mockClear(); localStorage.clear();
  cursor("gone");
  m.pending.mockRejectedValueOnce(new Error("client terminated"));
  cleanup();
  render(<HouseholdsProvider><Show /></HouseholdsProvider>);
  await act(async () => m.next(snap(["h1"])));
  expect(localStorage.getItem(WIPE_FLAG)).toBeNull(); // nothing is deleted without knowing the edits were sent
  expect(m.replace).toHaveBeenCalledWith("/");
});
test("a list from the device cache never wipes", async () => {
  cursor("gone");
  await act(async () => m.next(snap([], true)));
  expect(m.pending).not.toHaveBeenCalled();
});
test("households that are still there, or never held data here, wipe nothing", async () => {
  cursor("h1"); cursor("h2");
  await act(async () => m.next(snap(["h1", "h2", "h3"])));
  expect(m.pending).not.toHaveBeenCalled();
});
