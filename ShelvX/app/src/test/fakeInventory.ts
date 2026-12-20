/**
 * Test double for the inventory layer: pages read it through the mocked `useInventory` and writes change it
 * at once, like the device cache does. Use from `vi.mock` factories (see ItemsPage.test.tsx).
 */
import { vi } from "vitest";
import { buildTree, type FileRef } from "@shelvx/shared";

export interface FakeItem {
  id: string; name: string; description: string; quantity: number; condition: string; locationId: string; category: string;
  brand: string; model: string; tags: string[]; purchaseDate: string | null; warrantyExpiresOn: string | null;
  photo: FileRef | null; documents: FileRef[]; deletedAt: { toMillis(): number } | null; pending: boolean;
}
export interface FakeLocation { id: string; name: string; kind: string; parentId: string | null; deletedAt: null; pending: boolean }

const subs = new Set<() => void>();
export const fake = {
  items: [] as FakeItem[], trash: [] as FakeItem[], locations: [] as FakeLocation[], online: true, nextId: 1,
  notify() { subs.forEach((f) => f()); },
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
  reset() { Object.assign(fake, { items: [], trash: [], locations: [], online: true, nextId: 1 }); },
};

export const item = (id: string, over: Partial<FakeItem> = {}): FakeItem => ({
  id, name: `Item ${id}`, description: "", quantity: 1, condition: "good", locationId: "l1", category: "tools", brand: "", model: "",
  tags: [], purchaseDate: null, warrantyExpiresOn: null, photo: null, documents: [], deletedAt: null, pending: false, ...over,
});
export const loc = (id: string, name: string, parentId: string | null = null): FakeLocation =>
  ({ id, name, kind: "room", parentId, deletedAt: null, pending: false });

export const api = {
  createItem: vi.fn(), updateItem: vi.fn(), trashItem: vi.fn(), restoreItem: vi.fn(),
  createLocation: vi.fn(), updateLocation: vi.fn(), deleteLocation: vi.fn(),
};

/** Resets the store and installs the default fake write behaviour. Call from `beforeEach`. */
export function resetFake(): void {
  fake.reset();
  Object.values(api).forEach((f) => f.mockReset());
  api.createItem.mockImplementation((_c: unknown, input: Partial<FakeItem>) => {
    const id = `new${fake.nextId++}`;
    fake.items = [...fake.items, item(id, { ...input, pending: true })]; fake.notify(); return id;
  });
  api.updateItem.mockImplementation((_c: unknown, id: string, ch: Partial<FakeItem>) => {
    fake.items = fake.items.map((i) => (i.id === id ? { ...i, ...ch, pending: true } : i)); fake.notify();
  });
  api.trashItem.mockImplementation((_c: unknown, id: string) => {
    const it = fake.items.find((i) => i.id === id)!;
    fake.items = fake.items.filter((i) => i.id !== id);
    fake.trash = [...fake.trash, { ...it, deletedAt: { toMillis: () => Date.now() } }]; fake.notify();
  });
  api.restoreItem.mockImplementation((_c: unknown, id: string) => {
    const it = fake.trash.find((i) => i.id === id)!;
    fake.trash = fake.trash.filter((i) => i.id !== id);
    fake.items = [...fake.items, { ...it, deletedAt: null }]; fake.notify();
  });
  api.createLocation.mockImplementation((_c: unknown, input: Partial<FakeLocation>) => {
    const id = `nl${fake.nextId++}`;
    fake.locations = [...fake.locations, { ...loc(id, "", null), ...input, id }]; fake.notify(); return id;
  });
}

/** Factory for `vi.mock("../inventory/InventoryProvider", ...)`. */
export async function providerMock(onError: (e: Error) => void = () => {}) {
  const React = await import("react");
  return {
    useWriteContext: () => ({ uid: "u1", householdId: "h1", onError }),
    useInventory: () => {
      const [, force] = React.useReducer((n: number) => n + 1, 0);
      React.useEffect(() => { const off = fake.subscribe(force); return () => { off(); }; }, []);
      return {
        loaded: true, items: fake.items, trash: fake.trash, locations: fake.locations, today: "2026-12-17", pendingCount: 0, writeError: null,
        tree: buildTree(fake.locations.map((l) => ({ id: l.id, name: l.name, kind: l.kind as never, parentId: l.parentId }))),
      };
    },
  };
}
