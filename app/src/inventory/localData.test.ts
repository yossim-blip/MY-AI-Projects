import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ docs: new Map<string, { exists?: boolean; pending: boolean }>(), colls: new Map<string, boolean[]>() }));
vi.mock("../firebase", () => ({ db: {} }));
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

import { hasPendingChanges } from "./localData";

describe("hasPendingChanges", () => {
  beforeEach(() => { m.docs.clear(); m.colls.clear(); });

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
  it("ignores confirmed profile and household documents", async () => {
    m.docs.set("users/u1", { pending: false });
    m.docs.set("households/h1", { pending: false });
    expect(await hasPendingChanges("h1", "u1")).toBe(false);
  });
});
