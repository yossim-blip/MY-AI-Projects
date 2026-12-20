/**
 * Delivers waiting messages of the outbox. Each one is claimed in a transaction first, so parallel runs never send the
 * same message twice. The person, the device and the items are all
 * checked at this moment, not when it was queued.
 */
import { Timestamp, type DocumentReference, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { daysLeft, todayIn } from "@shelvx/shared";
import { cleanName, mailFor, pushFor, type AlertContent } from "./messages";
import type { AlertDeps } from "./run";

const MAX_ATTEMPTS = 3;
const BATCH = 300;
/** A claimed message older than this belongs to a run that died. It may have been sent, so it is not repeated. */
const INTERRUPTED_AFTER_MS = 10 * 60_000;
/** A message queued before noon that waited longer than this would arrive at night. */
const TOO_LATE_AFTER_MS = 8 * 3_600_000;

/** Takes a waiting message for this run. False when another run has it. */
const claim = (db: Firestore, ref: DocumentReference, now: Date) => db.runTransaction(async (tx) => {
  const d = await tx.get(ref);
  if (d.get("status") !== "pending") return false;
  tx.update(ref, { status: "sending", claimedAt: Timestamp.fromDate(now), attempts: (d.get("attempts") as number) + 1 });
  return true;
});

/** Sends one message. `skipped`: the person, the device or every item no longer needs it. Throws when sending failed. */
async function sendOne(db: Firestore, deps: AlertDeps, msg: DocumentSnapshot, now: Date): Promise<"sent" | "skipped"> {
  const uid = msg.get("uid") as string;
  const householdRef = db.doc(`households/${msg.get("householdId") as string}`);
  const [household, member, profile] = await db.getAll(householdRef, householdRef.collection("members").doc(uid), db.doc(`users/${uid}`));
  const channel = msg.get("channel") as "email" | "push";
  if (!household!.exists || !member!.exists || profile!.get(channel === "email" ? "emailEnabled" : "pushEnabled") !== true) return "skipped";
  const account = (await deps.accounts([uid])).get(uid);
  if (!account) return "skipped";

  const queued = msg.get("items") as { itemId: string; expiresOn: string }[];
  const docs = await db.getAll(...queued.map((i) => householdRef.collection("items").doc(i.itemId)));
  const today = todayIn(household!.get("timeZone") as string, now);
  const items = queued.flatMap(({ expiresOn }, i) => {
    const d = docs[i]!;
    const same = d.exists && d.get("deletedAt") === null && d.get("warrantyExpiresOn") === expiresOn;
    return same ? [{ name: cleanName(d.get("name")), expiresOn, days: daysLeft(expiresOn, today) }] : [];
  });
  if (items.length === 0) return "skipped";
  const content: AlertContent = {
    locale: profile!.get("locale") as string, household: household!.get("name") as string, householdId: household!.id, appUrl: deps.appUrl, items,
  };
  if (channel === "email") {
    if (!account.email) return "skipped";
    await deps.mail.send(mailFor(content, account.email));
    return "sent";
  }
  const device = await profile!.ref.collection("devices").doc(msg.get("deviceId") as string).get();
  if (!device.exists) return "skipped";
  // A password reset signs lost phones out, so a device not confirmed since then must not go on showing alerts.
  const current = (device.get("lastSeenAt") as Timestamp).toMillis() >= account.validAfter;
  if (current && await deps.push.send(device.get("fcmToken") as string, pushFor(content)) === "sent") return "sent";
  await device.ref.delete();
  return "skipped";
}

/** A short machine code for the admin: never the provider's message, which may hold an address. */
export const codeOf = (e: unknown): string => {
  const code = String((e as { code?: unknown })?.code ?? "unknown");
  return /^[\w/-]{1,60}$/.test(code) ? code : "unknown";
};

/** Sends everything that waits. A failure goes back to waiting until its third attempt. */
export async function deliverAlerts(db: Firestore, deps: AlertDeps, now: Date): Promise<{ sent: number; failed: number }> {
  const outbox = db.collection("outbox");
  const stuck = (await outbox.where("status", "==", "sending").limit(BATCH).get()).docs
    .filter((d) => now.getTime() - (d.get("claimedAt") as Timestamp).toMillis() > INTERRUPTED_AFTER_MS);
  for (const d of stuck) await d.ref.update({ status: "failed", code: "interrupted" });

  let sent = 0;
  let failed = stuck.length;
  for (const msg of (await outbox.where("status", "==", "pending").limit(BATCH).get()).docs) {
    if (now.getTime() - (msg.get("queuedAt") as Timestamp).toMillis() > TOO_LATE_AFTER_MS) {
      await msg.ref.update({ status: "failed", code: "too_late" });
      failed++;
      continue;
    }
    try {
      if (!(await claim(db, msg.ref, now))) continue;
      let result: { status: string; code: string | null };
      try {
        result = { status: await sendOne(db, deps, msg, now), code: null };
      } catch (e) {
        const last = (msg.get("attempts") as number) + 1 >= MAX_ATTEMPTS;
        result = { status: last ? "failed" : "pending", code: codeOf(e) };
      }
      if (result.status === "sent") sent++;
      if (result.code) failed++;
      await msg.ref.update(result);
    } catch (e) {
      // The result could not be saved. The message stays "sending" and is closed later as interrupted, never sent again.
      logger.error(`alerts: message ${msg.id} could not be updated`, codeOf(e));
    }
  }
  return { sent, failed };
}
