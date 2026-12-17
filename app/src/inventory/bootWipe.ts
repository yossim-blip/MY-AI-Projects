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
/** The app's other tabs start again when this key changes. */
const RESTART_KEY = "shelvx.restart";
/**
 * Starts this tab again when another one called `restartAndWipe`. Must run before `wipeIfFlagged`: a request made after
 * this tab looked at the flag would otherwise be missed, and the other tab would delete the database under this one.
 */
export function watchRestart(): void {
  window.addEventListener("storage", (e) => { if (e.key === RESTART_KEY) window.location.replace("/"); });
}
/**
 * Wipes this device by starting again in every tab. The wipe itself runs at the start, before Firestore opens, so no tab
 * can delete the database under another one. Opens the first page: the current one may belong to a lost household.
 */
export function restartAndWipe(): void {
  armWipe();
  localStorage.setItem(RESTART_KEY, crypto.randomUUID());
  window.location.replace("/");
}
/** localStorage prefixes that belong to the signed-in user; `shelvx.locale` is kept on purpose. */
const USER_PREFIXES = ["shelvx.sync.", "shelvx.user."];

/** Households of this user with inventory on this device (each one has sync cursors, see sync.ts). */
export function localHouseholds(uid: string): string[] {
  const prefix = `shelvx.sync.${uid}.`;
  return [...new Set(Object.keys(localStorage).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length, k.lastIndexOf("."))))];
}

/** Whether anyone's inventory is on this device. */
export const hasLocalInventory = (): boolean => Object.keys(localStorage).some((k) => k.startsWith("shelvx.sync."));

/** Removes the sync cursors and per-user settings of this device. */
export function clearUserStorage(): void {
  for (const key of Object.keys(localStorage)) if (USER_PREFIXES.some((p) => key.startsWith(p))) localStorage.removeItem(key);
}

/** A tab that does not let go of the database delays the start by at most this long; the browser deletes it afterwards. */
const BLOCKED_TIMEOUT_MS = 3_000;

/** Deletes every Firestore IndexedDB database of this origin. */
async function deleteFirestoreDatabases(): Promise<void> {
  const dbs = (await indexedDB.databases?.()) ?? [];
  await Promise.all(dbs.filter((d) => d.name?.startsWith("firestore/")).map((d) => new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(d.name!);
    req.onsuccess = req.onerror = () => resolve();
    req.onblocked = () => setTimeout(resolve, BLOCKED_TIMEOUT_MS);
  })));
}

/** Clears the photo cache and withdraws the flag, or leaves a flag for the photos only. */
export async function finishPhotoWipe(): Promise<void> {
  if (await clearPhotoCache()) localStorage.removeItem(WIPE_FLAG);
  else localStorage.setItem(WIPE_FLAG, "photos");
}

/**
 * At app start: carries out a wipe that was asked for (lost household) or could not complete at sign-out. Tabs that
 * start together take turns, so only the first one wipes.
 */
export async function wipeIfFlagged(): Promise<void> {
  if (navigator.locks) await navigator.locks.request(WIPE_FLAG, wipe);
  else await wipe();
}

async function wipe(): Promise<void> {
  const flag = localStorage.getItem(WIPE_FLAG);
  if (flag === null) return;
  if (flag !== "photos") { await deleteFirestoreDatabases(); clearUserStorage(); }
  await finishPhotoWipe();
}
