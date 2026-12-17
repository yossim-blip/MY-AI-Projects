/**
 * Inventory writes. Each function starts the Firestore write and returns at once: offline, the write
 * promise does not settle until the server answers, so the UI must never await it. A failure is
 * reported through `ctx.onError`. Every write stamps `updatedAt` (server time), which the delta sync relies on.
 */
import { collection, doc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { ItemInput, LocationKind } from "@shelvx/shared";
import { db, functions } from "../firebase";

export interface WriteContext { uid: string; householdId: string; onError(e: Error): void }
export interface LocationInput { name: string; kind: LocationKind; parentId: string | null }

const toError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));
const itemsPath = (c: WriteContext) => `households/${c.householdId}/items`;
const locationsPath = (c: WriteContext) => `households/${c.householdId}/locations`;
const fire = (ctx: WriteContext, p: Promise<unknown>) => { p.catch((e) => ctx.onError(toError(e))); };

/** Creates an item and returns its new id. */
export function createItem(ctx: WriteContext, input: ItemInput): string {
  const ref = doc(collection(db, itemsPath(ctx)));
  fire(ctx, setDoc(ref, {
    ...input, photo: null, documents: [], createdBy: ctx.uid, updatedBy: ctx.uid,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), deletedAt: null,
  }));
  return ref.id;
}

/** Updates only the given fields of an item. */
export function updateItem(ctx: WriteContext, id: string, changes: Partial<ItemInput>): void {
  fire(ctx, updateDoc(doc(db, itemsPath(ctx), id), { ...changes, updatedAt: serverTimestamp(), updatedBy: ctx.uid }));
}

/** Moves an item to the trash (works offline). */
export function trashItem(ctx: WriteContext, id: string): void {
  fire(ctx, updateDoc(doc(db, itemsPath(ctx), id), { deletedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: ctx.uid }));
}

/** Restores an item from the trash. */
export function restoreItem(ctx: WriteContext, id: string): void {
  fire(ctx, updateDoc(doc(db, itemsPath(ctx), id), { deletedAt: null, updatedAt: serverTimestamp(), updatedBy: ctx.uid }));
}

/** Creates a location and returns its new id. */
export function createLocation(ctx: WriteContext, input: LocationInput): string {
  const ref = doc(collection(db, locationsPath(ctx)));
  fire(ctx, setDoc(ref, { ...input, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), deletedAt: null }));
  return ref.id;
}

/** Renames or moves a location. */
export function updateLocation(ctx: WriteContext, id: string, changes: Partial<LocationInput>): void {
  fire(ctx, updateDoc(doc(db, locationsPath(ctx), id), { ...changes, updatedAt: serverTimestamp() }));
}

/** Deletes an empty location on the server (needs a network). `not_empty` means it still holds items or sub-locations. */
export async function deleteLocation(householdId: string, id: string): Promise<"deleted" | "not_empty"> {
  const call = httpsCallable<{ householdId: string; locationId: string }, { status: "deleted" | "not_empty" }>(functions, "deleteLocation");
  return (await call({ householdId, locationId: id })).data.status;
}
