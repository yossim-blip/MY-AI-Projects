import { Timestamp, getFirestore, type Firestore, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { purgeInvites } from "./invites";

const RETENTION_DAYS = 30;
const BATCH = 400;
const PARALLEL_FILE_DELETES = 10;

/** The part of a Cloud Storage bucket the purge uses (a real `Bucket` fits). */
export interface PurgeBucket { deleteFiles(query: { prefix: string }): Promise<unknown> }

const expired = (db: Firestore, group: string, cutoff: Timestamp) =>
  db.collectionGroup(group).where("deletedAt", "<", cutoff).orderBy("deletedAt");

/** Locations hold no files: delete them in batches. */
async function purgeLocations(db: Firestore, cutoff: Timestamp): Promise<number> {
  let total = 0;
  for (;;) {
    const snap = await expired(db, "locations", cutoff).limit(BATCH).get();
    if (snap.empty) return total;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    total += snap.size;
    if (snap.size < BATCH) return total;
  }
}

/** Deletes every file under an item's folder (`.../items/{id}/`, the slash keeps `i1` apart from `i10`). */
async function deleteItemFiles(bucket: PurgeBucket, doc: QueryDocumentSnapshot): Promise<boolean> {
  try { await bucket.deleteFiles({ prefix: `${doc.ref.path}/` }); return true; } catch { return false; }
}

/**
 * Items: the files go first, and the document only when they are gone, so a storage failure never leaves files
 * that nothing points to. Documents that failed still match the query, hence paging with `startAfter`.
 */
async function purgeItems(db: Firestore, bucket: PurgeBucket, cutoff: Timestamp): Promise<{ deleted: number; failed: number }> {
  let deleted = 0;
  let failed = 0;
  let last: QueryDocumentSnapshot | undefined;
  for (;;) {
    const q = expired(db, "items", cutoff).limit(BATCH);
    const snap = await (last ? q.startAfter(last) : q).get();
    if (snap.empty) break;
    const gone: QueryDocumentSnapshot[] = [];
    for (let i = 0; i < snap.docs.length; i += PARALLEL_FILE_DELETES) {
      const chunk = snap.docs.slice(i, i + PARALLEL_FILE_DELETES);
      const done = await Promise.all(chunk.map((d) => deleteItemFiles(bucket, d)));
      chunk.forEach((d, n) => (done[n] ? gone.push(d) : failed++));
    }
    const batch = db.batch();
    gone.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += gone.length;
    if (snap.size < BATCH) break;
    last = snap.docs[snap.docs.length - 1];
  }
  return { deleted, failed };
}

/**
 * Permanently deletes items (with their files) and locations trashed more than 30 days before `now`.
 * Returns the counts; `failed` items stay until the next run.
 */
export async function purgeDeleted(db: Firestore, bucket: PurgeBucket, now: Date): Promise<{ items: number; locations: number; failed: number }> {
  const cutoff = Timestamp.fromMillis(now.getTime() - RETENTION_DAYS * 86_400_000);
  const items = await purgeItems(db, bucket, cutoff);
  return { items: items.deleted, locations: await purgeLocations(db, cutoff), failed: items.failed };
}

/** Hourly maintenance: the one scheduled job of the product. Later stages add their work here. */
export const maintenance = onSchedule({ region: "us-east1", schedule: "every 60 minutes", timeoutSeconds: 540 }, async () => {
  const result = await purgeDeleted(getFirestore(), getStorage().bucket(), new Date());
  await purgeInvites(getFirestore(), new Date());
  if (result.failed > 0) logger.warn(`purge: ${result.failed} item(s) kept because their files could not be deleted`);
});
