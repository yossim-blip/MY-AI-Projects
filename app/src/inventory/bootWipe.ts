/**
 * Wipe helpers that must not import Firebase: `wipeIfFlagged` runs at app start, before Firestore opens
 * its IndexedDB database.
 */
import { clearPhotoCache } from "../files/photoCache";

/** `"1"`: everything is to be wiped. `"photos"`: only the photo cache is left to wipe. */
export const WIPE_FLAG = "shelvx.wipe";
/** Marks this device as to be wiped at the next start, in case the app is closed before the wipe completes. */
export const armWipe = () => localStorage.setItem(WIPE_FLAG, "1");
/** Withdraws `armWipe` (sign-out failed, so nothing is to be wiped). */
export const disarmWipe = () => localStorage.removeItem(WIPE_FLAG);
/** localStorage prefixes that belong to the signed-in user; `shelvx.locale` is kept on purpose. */
const USER_PREFIXES = ["shelvx.sync.", "shelvx.user."];

/** Households of this user with inventory on this device (each one has sync cursors, see sync.ts). */
export function localHouseholds(uid: string): string[] {
  const prefix = `shelvx.sync.${uid}.`;
  return [...new Set(Object.keys(localStorage).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length, k.lastIndexOf("."))))];
}

/** Removes the sync cursors and per-user settings of this device. */
export function clearUserStorage(): void {
  for (const key of Object.keys(localStorage)) if (USER_PREFIXES.some((p) => key.startsWith(p))) localStorage.removeItem(key);
}

/** Deletes every Firestore IndexedDB database of this origin. */
async function deleteFirestoreDatabases(): Promise<void> {
  const dbs = (await indexedDB.databases?.()) ?? [];
  await Promise.all(dbs.filter((d) => d.name?.startsWith("firestore/")).map((d) => new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(d.name!);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  })));
}

/** Clears the photo cache and withdraws the flag, or leaves a flag for the photos only. */
export async function finishPhotoWipe(): Promise<void> {
  if (await clearPhotoCache()) localStorage.removeItem(WIPE_FLAG);
  else localStorage.setItem(WIPE_FLAG, "photos");
}

/** At app start: finishes a wipe that could not complete at sign-out (another tab held the database). */
export async function wipeIfFlagged(): Promise<void> {
  const flag = localStorage.getItem(WIPE_FLAG);
  if (flag === null) return;
  if (flag !== "photos") { await deleteFirestoreDatabases(); clearUserStorage(); }
  await finishPhotoWipe();
}
