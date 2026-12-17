import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  next: (_s: unknown) => {}, pending: vi.fn(), wipe: vi.fn(), replace: vi.fn(), getDoc: vi.fn(), arm: vi.fn(), hid: "h1",
}));
vi.mock("../firebase", () => ({ db: {}, functions: {}, auth: {} }));
vi.mock("firebase/functions", () => ({ httpsCallable: vi.fn() }));
vi.mock("firebase/firestore", () => ({
  collectionGroup: vi.fn(), query: vi.fn(), where: vi.fn(), collection: vi.fn(), updateDoc: vi.fn(),
  doc: (_d: unknown, p: string) => p, getDoc: m.getDoc,
  onSnapshot: (_q: unknown, _o: unknown, cb: (s: unknown) => void) => { m.next = cb; return () => {}; },
  waitForPendingWrites: m.pending,
}));
vi.mock("../inventory/localData", () => ({ wipeLocalData: m.wipe }));
vi.mock("../session/SessionProvider", () => ({
  useSession: () => ({ session: { status: "ready", uid: "u1", profile: { activeHouseholdId: m.hid }, household: { name: "Active" } } }),
}));
import { HouseholdsProvider, useHouseholds } from "./HouseholdsProvider";

const Show = () => <ul>{useHouseholds().map((h) => <li key={h.id}>{h.id}:{h.name}</li>)}</ul>;
const snap = (ids: string[], fromCache = false) => ({
  metadata: { fromCache }, docs: ids.map((id) => ({ ref: { parent: { parent: { id } } }, get: () => null })),
});
const cursor = (hid: string) => localStorage.setItem(`shelvx.sync.u1.${hid}.items`, "{}");
const list = () => screen.queryAllByRole("listitem").map((li) => li.textContent);

beforeEach(() => {
  localStorage.clear();
  for (const f of [m.pending, m.wipe, m.replace, m.getDoc]) f.mockReset().mockResolvedValue(undefined);
  m.getDoc.mockImplementation(async (p: string) => ({ get: () => `Name of ${p}` }));
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, replace: m.replace } });
  render(<HouseholdsProvider><Show /></HouseholdsProvider>);
});

test("lists the person's households; the open one is named without a read", async () => {
  expect(list()).toEqual(["h1:Active"]);
  await act(async () => m.next(snap(["h1", "h2"])));
  expect(list()).toEqual(["h1:Active", "h2:Name of households/h2"]);
  expect(m.getDoc).toHaveBeenCalledTimes(1);
});
test("losing a household with data on this device wipes it after waiting writes reached the server", async () => {
  cursor("h1"); cursor("gone");
  let settle: () => void = () => {};
  m.pending.mockReturnValueOnce(new Promise<void>((r) => { settle = r; }));
  await act(async () => m.next(snap(["h1"])));
  expect(m.wipe).not.toHaveBeenCalled();
  await act(async () => m.next(snap(["h1"]))); // a second snapshot meanwhile must not start a second wipe
  await act(async () => settle());
  expect(m.wipe).toHaveBeenCalledTimes(1);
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
