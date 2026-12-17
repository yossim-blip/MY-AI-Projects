/** Device-local inventory data: pending-change check and the wipe done at sign-out. */
import { clearIndexedDbPersistence, collection, doc, getDocFromCache, getDocsFromCache, terminate } from "firebase/firestore";
import { clearPhotoCache } from "../files/photoCache";
import { db } from "../firebase";
import { WIPE_FLAG, armWipe, clearUserStorage, localHouseholds } from "./bootWipe";

/**
 * True when items or locations of any household on this device, or the user's profile or household document (settings),
 * still have writes the server has not accepted. `householdId` is the open one.
 */
export async function hasPendingChanges(householdId: string, uid: string): Promise<boolean> {
  // An unavailable cache or a document that is not cached cannot have pending writes.
  const pendingDoc = (path: string) => getDocFromCache(doc(db, path)).then((d) => d.metadata.hasPendingWrites, () => false);
  const pendingColl = (hid: string, name: string) => getDocsFromCache(collection(db, `households/${hid}/${name}`))
    .then((s) => s.docs.some((d) => d.metadata.hasPendingWrites), () => false);
  const homes = [...new Set([householdId, ...localHouseholds(uid)])];
  const found = await Promise.all([
    pendingDoc(`users/${uid}`),
    ...homes.flatMap((h) => [pendingColl(h, "items"), pendingColl(h, "locations"), pendingDoc(`households/${h}`)]),
  ]);
  return found.some(Boolean);
}

/**
 * Removes the device copy of the inventory and of viewed photos: terminates Firestore, clears its IndexedDB data and the sync
 * cursors. If clearing fails (another tab holds the database), a flag makes the next start delete it
 * before Firestore opens (`wipeIfFlagged` in bootWipe.ts).
 */
export async function wipeLocalData(): Promise<void> {
  armWipe();
  const photosGone = await clearPhotoCache(); // before the flag is withdrawn: a photo must not outlive the access
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
    if (photosGone) localStorage.removeItem(WIPE_FLAG);
    else localStorage.setItem(WIPE_FLAG, "photos");
  } catch { /* retried at the next start */ }
  clearUserStorage();
}
