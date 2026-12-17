/**
 * Delivers waiting messages of the outbox. Each one is claimed in a transaction first, so parallel runs never send the
 * same message twice. Whether the person may still get it is checked at this moment, not when it was queued.
 */
import { Timestamp, type DocumentReference, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { daysLeft, todayIn } from "@shelvx/shared";
import { mailFor, pushFor, type AlertContent } from "./messages";
import type { AlertDeps } from "./run";

const MAX_ATTEMPTS = 3;
const BATCH = 300;
/** A claimed message older than this belongs to a run that died. It may have been sent, so it is not repeated. */
const INTERRUPTED_AFTER_MS = 10 * 60_000;
/** A message that waited longer than this is no longer a morning alert. */
const TOO_LATE_AFTER_MS = 12 * 3_600_000;

type Outcome = { status: "sent" } | { status: "skipped" };

/** Takes a waiting message for this run. False when another run has it. */
const claim = (db: Firestore, ref: DocumentReference, now: Date) => db.runTransaction(async (tx) => {
  const d = await tx.get(ref);
  if (d.get("status") !== "pending") return false;
  tx.update(ref, { status: "sending", claimedAt: Timestamp.fromDate(now), attempts: (d.get("attempts") as number) + 1 });
  return true;
});

async function sendOne(db: Firestore, deps: AlertDeps, msg: DocumentSnapshot, now: Date): Promise<Outcome> {
  const uid = msg.get("uid") as string;
  const householdRef = db.doc(`households/${msg.get("householdId") as string}`);
  const [household, member, profile] = await db.getAll(householdRef, householdRef.collection("members").doc(uid), db.doc(`users/${uid}`));
  const channel = msg.get("channel") as "email" | "push";
  if (!household!.exists || !member!.exists || profile!.get(channel === "email" ? "emailEnabled" : "pushEnabled") !== true) return { status: "skipped" };

  const today = todayIn(household!.get("timeZone") as string, now);
  const content: AlertContent = {
    locale: profile!.get("locale") as string, household: household!.get("name") as string, appUrl: deps.appUrl, total: msg.get("total") as number,
    items: (msg.get("items") as { name: string; expiresOn: string }[]).map((i) => ({ ...i, days: daysLeft(i.expiresOn, today) })),
  };
  if (channel === "email") {
    const to = (await deps.emails([uid])).get(uid);
    if (!to) return { status: "skipped" };
    await deps.mail.send(mailFor(content, to));
    return { status: "sent" };
  }
  const devices = await profile!.ref.collection("devices").get();
  let sent = 0;
  let error: unknown = null;
  for (const d of devices.docs) {
    try {
      if (await deps.push.send(d.get("fcmToken") as string, pushFor(content)) === "sent") sent++;
      else await d.ref.delete();
    } catch (e) { error = e; }
  }
  if (sent === 0 && error) throw error; // once one device has it, a retry would repeat it there
  return { status: sent > 0 ? "sent" : "skipped" };
}

/** A short machine code for the admin: never the provider's message, which may hold an address. */
const codeOf = (e: unknown): string => {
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
    if (!(await claim(db, msg.ref, now))) continue;
    try {
      const { status } = await sendOne(db, deps, msg, now);
      await msg.ref.update({ status, code: null });
      if (status === "sent") sent++;
    } catch (e) {
      const last = (msg.get("attempts") as number) + 1 >= MAX_ATTEMPTS;
      await msg.ref.update({ status: last ? "failed" : "pending", code: codeOf(e) });
      failed++;
    }
  }
  return { sent, failed };
}
