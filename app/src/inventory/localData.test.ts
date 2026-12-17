import { beforeEach, describe, expect, it, test, vi } from "vitest";

const m = vi.hoisted(() => ({ clearPhotos: vi.fn(async () => true), docs: new Map<string, { exists?: boolean; pending: boolean }>(), colls: new Map<string, boolean[]>() }));
vi.mock("../firebase", () => ({ db: {} }));
vi.mock("../files/photoCache", () => ({ clearPhotoCache: m.clearPhotos }));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, path: string) => ({ path }),
  doc: (_db: unknown, path: string) => ({ path }),
  getDocsFromCache: async (c: { path: string }) => ({ docs: (m.colls.get(c.path) ?? []).map((p) => ({ metadata: { hasPendingWrites: p } })) }),
  getDocFromCache: async (d: { path: string }) => {
    const v = m.docs.get(d.path);
    if (!v) throw new Error("not in cache");
    return { metadata: { hasPendingWrites: v.pending } };
  },
  terminate: vi.fn(), clearIndexedDbPersistence: vi.fn(),
}));

import { hasPendingChanges, wipeLocalData } from "./localData";
import { WIPE_FLAG, localHouseholds, watchRestart, wipeIfFlagged } from "./bootWipe";

describe("hasPendingChanges", () => {
  beforeEach(() => { m.docs.clear(); m.colls.clear(); localStorage.clear(); });

  it("is false when nothing is pending or cached", async () => {
    expect(await hasPendingChanges("h1", "u1")).toBe(false);
  });
  it("sees a pending item", async () => {
    m.colls.set("households/h1/items", [false, true]);
    expect(await hasPendingChanges("h1", "u1")).toBe(true);
  });
  it("sees a pending profile change (language, consent)", async () => {
    m.docs.set("users/u1", { pending: true });
    expect(await hasPendingChanges("h1", "u1")).toBe(true);
  });
  it("sees a pending household change (rename)", async () => {
    m.docs.set("households/h1", { pending: true });
    expect(await hasPendingChanges("h1", "u1")).toBe(true);
  });
  it("covers every household with data on this device, not only the open one", async () => {
    localStorage.setItem("shelvx.sync.u1.cabin.items", "{}");
    m.colls.set("households/cabin/locations", [true]);
    expect(await hasPendingChanges("h1", "u1")).toBe(true);
  });
  it("ignores confirmed profile and household documents", async () => {
    m.docs.set("users/u1", { pending: false });
    m.docs.set("households/h1", { pending: false });
    expect(await hasPendingChanges("h1", "u1")).toBe(false);
  });
});

test("localHouseholds lists this user's households from the sync cursors, once each", () => {
  localStorage.clear();
  for (const k of ["u1.h1.items", "u1.h1.locations", "u1.h2.items", "u2.h3.items"]) localStorage.setItem(`shelvx.sync.${k}`, "{}");
  expect(localHouseholds("u1").sort()).toEqual(["h1", "h2"]);
});

test("a tab starts again when another one asks for a wipe, and for nothing else", () => {
  const replace = vi.fn();
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, replace } });
  watchRestart();
  window.dispatchEvent(new StorageEvent("storage", { key: "shelvx.locale" }));
  expect(replace).not.toHaveBeenCalled();
  window.dispatchEvent(new StorageEvent("storage", { key: "shelvx.restart" }));
  expect(replace).toHaveBeenCalledWith("/");
});

describe("device photo cache", () => {
  beforeEach(() => { m.clearPhotos.mockClear(); localStorage.clear(); });

  it("is cleared by the sign-out wipe", async () => {
    await wipeLocalData();
    expect(m.clearPhotos).toHaveBeenCalledTimes(1);
  });
  it("is cleared by the retried wipe at the next start, only when one is pending", async () => {
    vi.stubGlobal("indexedDB", { databases: async () => [] });
    await wipeIfFlagged();
    expect(m.clearPhotos).not.toHaveBeenCalled();
    localStorage.setItem(WIPE_FLAG, "1");
    await wipeIfFlagged();
    expect(m.clearPhotos).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(WIPE_FLAG)).toBeNull();
    vi.unstubAllGlobals();
  });
  it("two tabs starting together wipe once: the second waits, then finds nothing to do", async () => {
    let queue: Promise<unknown> = Promise.resolve();
    vi.stubGlobal("navigator", { locks: { request: (_n: string, fn: () => Promise<void>) => (queue = queue.then(fn)) } });
    const databases = vi.fn(async () => []);
    vi.stubGlobal("indexedDB", { databases });
    localStorage.setItem(WIPE_FLAG, "1");
    await Promise.all([wipeIfFlagged(), wipeIfFlagged()]);
    expect(databases).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
  it("that could not be cleared is retried at the next start without deleting the inventory again", async () => {
    m.clearPhotos.mockResolvedValueOnce(false);
    await wipeLocalData();
    expect(localStorage.getItem(WIPE_FLAG)).toBe("photos");
    const databases = vi.fn(async () => []);
    vi.stubGlobal("indexedDB", { databases });
    localStorage.setItem("shelvx.sync.u1.h1.items", "{}");
    await wipeIfFlagged();
    expect(databases).not.toHaveBeenCalled();
    expect(localStorage.getItem("shelvx.sync.u1.h1.items")).not.toBeNull();
    expect(localStorage.getItem(WIPE_FLAG)).toBeNull();
    vi.unstubAllGlobals();
  });
});
