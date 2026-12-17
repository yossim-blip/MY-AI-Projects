/** Device-local inventory data: pending-change check and the wipe done at sign-out. */
import { clearIndexedDbPersistence, collection, doc, getDocFromCache, getDocsFromCache, terminate } from "firebase/firestore";
import { db } from "../firebase";
import { WIPE_FLAG, clearUserStorage } from "./bootWipe";

/**
 * True when items or locations of the household, or the user's profile or household document (settings),
 * still have writes the server has not accepted.
 */
export async function hasPendingChanges(householdId: string, uid: string): Promise<boolean> {
  // An unavailable cache or a document that is not cached cannot have pending writes.
  const pendingDoc = (path: string) => getDocFromCache(doc(db, path)).then((d) => d.metadata.hasPendingWrites, () => false);
  const pendingColl = (name: string) => getDocsFromCache(collection(db, `households/${householdId}/${name}`))
    .then((s) => s.docs.some((d) => d.metadata.hasPendingWrites), () => false);
  const found = await Promise.all([pendingColl("items"), pendingColl("locations"), pendingDoc(`users/${uid}`), pendingDoc(`households/${householdId}`)]);
  return found.some(Boolean);
}

/**
 * Removes the device copy of the inventory: terminates Firestore, clears its IndexedDB data and the sync
 * cursors. If clearing fails (another tab holds the database), a flag makes the next start delete it
 * before Firestore opens (`wipeIfFlagged` in bootWipe.ts).
 */
export async function wipeLocalData(): Promise<void> {
  localStorage.setItem(WIPE_FLAG, "1");
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
    localStorage.removeItem(WIPE_FLAG);
  } catch { /* retried at the next start */ }
  clearUserStorage();
}
