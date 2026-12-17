import { Timestamp, getFirestore, type Firestore, type Query } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";

const RETENTION_DAYS = 30;
const BATCH = 400;

async function purgeGroup(db: Firestore, group: string, cutoff: Timestamp): Promise<number> {
  let total = 0;
  for (;;) {
    const q: Query = db.collectionGroup(group).where("deletedAt", "<", cutoff).limit(BATCH);
    const snap = await q.get();
    if (snap.empty) return total;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    total += snap.size;
    if (snap.size < BATCH) return total;
  }
}

/** Permanently deletes items and locations trashed more than 30 days before `now`. Returns the counts. */
export async function purgeDeleted(db: Firestore, now: Date): Promise<{ items: number; locations: number }> {
  const cutoff = Timestamp.fromMillis(now.getTime() - RETENTION_DAYS * 86_400_000);
  return { items: await purgeGroup(db, "items", cutoff), locations: await purgeGroup(db, "locations", cutoff) };
}

/** Hourly maintenance: the one scheduled job of the product. Later stages add their work here. */
export const maintenance = onSchedule({ region: "us-east1", schedule: "every 60 minutes" }, async () => {
  await purgeDeleted(getFirestore(), new Date());
});
