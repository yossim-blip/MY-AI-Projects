import { beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({ setDoc: vi.fn(), updateDoc: vi.fn() }));
vi.mock("../firebase", () => ({ db: {}, functions: {} }));
vi.mock("firebase/functions", () => ({ httpsCallable: () => async () => ({ data: { status: "deleted" } }) }));
vi.mock("firebase/firestore", () => ({
  collection: (_d: unknown, path: string) => ({ path }),
  doc: (a: { path?: string }, ...rest: string[]) => ({ path: a.path ? `${a.path}/${rest[0] ?? "auto1"}` : rest.join("/"), id: rest.at(-1) ?? "auto1" }),
  serverTimestamp: () => "SERVER_TIME",
  setDoc: m.setDoc, updateDoc: m.updateDoc,
}));
import { createItem, createLocation, restoreItem, trashItem, updateItem, updateLocation, deleteLocation, type WriteContext } from "./inventoryApi";

const onError = vi.fn();
const ctx: WriteContext = { uid: "u1", householdId: "h1", onError };
const input = { name: "Drill", description: "", quantity: 1, condition: "good" as const, locationId: "l1", category: "tools" as const,
  brand: "", model: "", tags: [], purchaseDate: null, warrantyExpiresOn: null };
beforeEach(() => { m.setDoc.mockReset(); m.updateDoc.mockReset(); onError.mockReset(); });

test("createItem returns an id while the write never settles", () => {
  m.setDoc.mockReturnValue(new Promise(() => {}));
  expect(createItem(ctx, input)).toBe("auto1");
  expect(onError).not.toHaveBeenCalled();
});
test("a rejected write reaches onError", async () => {
  m.updateDoc.mockRejectedValue(new Error("denied"));
  updateItem(ctx, "i1", { quantity: 2 });
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "denied" })));
});
test("createItem writes the full shape with server times and the caller", () => {
  m.setDoc.mockResolvedValue(undefined);
  createItem(ctx, input);
  const [ref, data] = m.setDoc.mock.calls[0]!;
  expect(ref.path).toBe("households/h1/items/auto1");
  expect(data).toMatchObject({ ...input, photo: null, documents: [], createdBy: "u1", updatedBy: "u1",
    createdAt: "SERVER_TIME", updatedAt: "SERVER_TIME", deletedAt: null });
});
test("updateItem sends only changed fields plus updatedAt and updatedBy", () => {
  m.updateDoc.mockResolvedValue(undefined);
  updateItem(ctx, "i1", { quantity: 3 });
  expect(m.updateDoc.mock.calls[0]![1]).toEqual({ quantity: 3, updatedAt: "SERVER_TIME", updatedBy: "u1" });
});
test("trash and restore set deletedAt", () => {
  m.updateDoc.mockResolvedValue(undefined);
  trashItem(ctx, "i1"); restoreItem(ctx, "i1");
  expect(m.updateDoc.mock.calls[0]![1]).toEqual({ deletedAt: "SERVER_TIME", updatedAt: "SERVER_TIME", updatedBy: "u1" });
  expect(m.updateDoc.mock.calls[1]![1]).toEqual({ deletedAt: null, updatedAt: "SERVER_TIME", updatedBy: "u1" });
});
test("locations: create writes deletedAt null; update sends changes plus updatedAt", () => {
  m.setDoc.mockResolvedValue(undefined); m.updateDoc.mockResolvedValue(undefined);
  expect(createLocation(ctx, { name: "Garage", kind: "room", parentId: null })).toBe("auto1");
  expect(m.setDoc.mock.calls[0]![1]).toEqual({ name: "Garage", kind: "room", parentId: null,
    createdAt: "SERVER_TIME", updatedAt: "SERVER_TIME", deletedAt: null });
  updateLocation(ctx, "l1", { name: "Shed" });
  expect(m.updateDoc.mock.calls[0]![1]).toEqual({ name: "Shed", updatedAt: "SERVER_TIME" });
});
test("deleteLocation returns the server status", async () => expect(await deleteLocation("h1", "l1")).toBe("deleted"));
