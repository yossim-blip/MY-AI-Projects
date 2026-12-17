/**
 * Warranty alerts, run by the hourly maintenance job. `queueAlerts` finds what is due in households where it is morning
 * and, in one atomic batch, records each threshold and puts one message per person, channel and device in the outbox.
 * `deliverAlerts` sends them. A crash between the two loses nothing, and a threshold can never be queued twice.
 */
import { Timestamp, type DocumentSnapshot, type Firestore, type Query } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { ALERT_WINDOW_DAYS, addDays, daysLeft, dueThreshold, isAlertHour, reminderId, todayIn } from "@shelvx/shared";
import { deliverAlerts } from "./deliver";
import type { MailSender, PushSender } from "./senders";

/** An account that may get alerts: its verified address, if any, and the time (ms) before which its sign-ins are void. */
export interface AlertAccount { email: string | null; validAfter: number }
/** What the job needs from outside. `accounts` leaves out disabled and deleted ones. */
export interface AlertDeps { mail: MailSender; push: PushSender; accounts(uids: string[]): Promise<Map<string, AlertAccount>>; appUrl: string }

/** One batch holds at most 500 writes: this leaves room for the messages. The rest follows in the next run. */
const MAX_DUE = 300;
/** Most devices alerted per person, the most recently used first. */
const MAX_DEVICES = 10;
const DAY_MS = 86_400_000;
const ALREADY_EXISTS = 6;

/** Time zones in use: one read each, by jumping from one to the next. Works for any name a browser reports. */
async function zonesInUse(db: Firestore): Promise<string[]> {
  const zones: string[] = [];
  const byZone = db.collection("households").orderBy("timeZone").limit(1);
  for (let snap = await byZone.get(); !snap.empty; snap = await byZone.startAfter(zones.at(-1)).get()) zones.push(snap.docs[0]!.get("timeZone") as string);
  return zones;
}

/** Queues what is due in one household. Returns the number of messages. */
async function queueHousehold(db: Firestore, deps: AlertDeps, home: DocumentSnapshot, now: Date): Promise<number> {
  const today = todayIn(home.get("timeZone") as string, now);
  const items = await home.ref.collection("items")
    .where("warrantyExpiresOn", ">=", today).where("warrantyExpiresOn", "<=", addDays(today, ALERT_WINDOW_DAYS)).orderBy("warrantyExpiresOn").get();
  const at = items.docs.filter((d) => d.get("deletedAt") === null).map((d) => {
    const expiresOn = d.get("warrantyExpiresOn") as string;
    const threshold = dueThreshold(daysLeft(expiresOn, today))!;
    return { expiresOn, threshold, itemId: d.id, ref: home.ref.collection("reminders").doc(reminderId(d.id, expiresOn, threshold)) };
  });
  if (at.length === 0) return 0;
  const known = await db.getAll(...at.map((a) => a.ref));
  const due = at.filter((_, i) => !known[i]!.exists).slice(0, MAX_DUE);
  if (due.length === 0) return 0;

  const uids = (await home.ref.collection("members").get()).docs.map((d) => d.id);
  const profiles = await db.getAll(...uids.map((u) => db.doc(`users/${u}`)));
  const accounts = await deps.accounts(uids);
  const targets: { uid: string; channel: "email" | "push"; deviceId: string | null }[] = [];
  for (const p of profiles.filter((x) => accounts.has(x.id))) {
    if (p.get("emailEnabled") === true && accounts.get(p.id)!.email) targets.push({ uid: p.id, channel: "email", deviceId: null });
    if (p.get("pushEnabled") !== true) continue;
    // One message per device, so that a failure on one is tried again without repeating the others.
    const devices = await p.ref.collection("devices").orderBy("lastSeenAt", "desc").limit(MAX_DEVICES).get();
    for (const d of devices.docs) targets.push({ uid: p.id, channel: "push", deviceId: d.id });
  }
  if (targets.length === 0) return 0; // nobody to tell: the threshold stays open for someone who turns alerts on later

  const batch = db.batch();
  const stamp = Timestamp.fromDate(now);
  for (const d of due) batch.create(d.ref, { itemId: d.itemId, expiresOn: d.expiresOn, threshold: d.threshold, sentAt: stamp });
  const listed = due.map(({ itemId, expiresOn }) => ({ itemId, expiresOn })); // no names: they are read when sending
  for (const t of targets) {
    batch.create(db.collection("outbox").doc(), {
      householdId: home.id, ...t, items: listed, status: "pending", attempts: 0, code: null, createdAt: stamp, queuedAt: stamp, claimedAt: null,
    });
  }
  try { await batch.commit(); } catch (e) {
    if ((e as { code?: number }).code === ALREADY_EXISTS) return 0; // a parallel run was first
    throw e;
  }
  return targets.length;
}

/** Queues due alerts for every household where it is morning. A household that fails is skipped and logged. */
export async function queueAlerts(db: Firestore, deps: AlertDeps, now: Date): Promise<{ queued: number; errors: number }> {
  let queued = 0;
  let errors = 0;
  for (const zone of (await zonesInUse(db)).filter((z) => isAlertHour(z, now))) {
    for (const home of (await db.collection("households").where("timeZone", "==", zone).select("timeZone").get()).docs) {
      try { queued += await queueHousehold(db, deps, home, now); } catch (e) { errors++; logger.error(`alerts: household ${home.id} failed`, e); }
    }
  }
  return { queued, errors };
}

/** Runs the whole job and records the result in `system/alerts` for the admin page. */
export async function runAlerts(db: Firestore, deps: AlertDeps, now: Date): Promise<{ queued: number; errors: number; sent: number; failed: number }> {
  const queue = await queueAlerts(db, deps, now);
  const result = { ...queue, ...(await deliverAlerts(db, deps, now)) };
  await db.doc("system/alerts").set({ lastRunAt: Timestamp.fromDate(now), ...result });
  return result;
}

async function purgeOlder(db: Firestore, q: Query): Promise<void> {
  for (;;) {
    const snap = await q.limit(400).get();
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    if (snap.size < 400) return;
  }
}
/** Deletes messages after 30 days and threshold records after 90 (longer than any cycle). */
export async function purgeAlerts(db: Firestore, now: Date): Promise<void> {
  const before = (days: number) => Timestamp.fromMillis(now.getTime() - days * DAY_MS);
  await purgeOlder(db, db.collection("outbox").where("createdAt", "<", before(30)));
  await purgeOlder(db, db.collectionGroup("reminders").where("sentAt", "<", before(90)));
}
