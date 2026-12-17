/** Device-local inventory data: pending-change check and the wipe done at sign-out. */
import { clearIndexedDbPersistence, collection, getDocsFromCache, terminate } from "firebase/firestore";
import { db } from "../firebase";
import { WIPE_FLAG, clearUserStorage } from "./bootWipe";

/** True when items or locations of the household still have writes the server has not accepted. */
export async function hasPendingChanges(householdId: string): Promise<boolean> {
  try {
    for (const name of ["items", "locations"]) {
      const snap = await getDocsFromCache(collection(db, `households/${householdId}/${name}`));
      if (snap.docs.some((d) => d.metadata.hasPendingWrites)) return true;
    }
  } catch { /* cache unavailable: nothing can be pending in it */ }
  return false;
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
