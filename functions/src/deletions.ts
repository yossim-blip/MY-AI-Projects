/**
 * Deleting an account or a household. A person asks, an administrator approves, and only then is anything deleted.
 * A waiting account has no access (`access.ts`) and can only cancel. An approved deletion is final: each step can be
 * repeated, so one that stopped halfway is finished by the hourly job.
 */
import { FieldValue, Timestamp, type DocumentReference, type DocumentSnapshot, type Firestore, type Query } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import {
  RECENT_SIGN_IN_MS, REMINDER_DAYS, isLocale, type AdminActions, type CancelDeletionResult, type DeletionType, type Locale, type RequestDeletionResult,
} from "@shelvx/shared";
import { parkIn, parkedRef, restoreIn } from "./access";
import { allowlistId, requireId, requireUid, type CallRequest } from "./accounts";
import type { AdminDeps } from "./admin/run";
import { codeOf } from "./alerts/deliver";
import { requireOwner, waitingInvites } from "./invites";
import { dropMember, withdrawDeletion } from "./members";

const DAY_MS = 86_400_000;
const requestRef = (db: Firestore, type: DeletionType, target: string): DocumentReference => db.doc(`deletionRequests/${type}_${target}`);

/** What is to be deleted: the caller's account, or a household. */
function targetOf(r: CallRequest): { uid: string; type: DeletionType; target: string } {
  const uid = requireUid(r);
  const type = ((r.data ?? {}) as { type?: unknown }).type;
  if (type === "account") return { uid, type, target: uid };
  if (type === "household") return { uid, type, target: requireId(r.data, "householdId") };
  throw new HttpsError("invalid-argument", "Bad type.");
}

const newRequest = (type: DeletionType, targetId: string, requestedBy: string, now: Date) => ({
  type, targetId, requestedBy, requestedAt: Timestamp.fromDate(now), status: "pending", decidedBy: null, decidedAt: null, reminded: 0, problem: null,
});

/** Validates and stores a request. Asking twice changes nothing. */
export async function requestDeletion(db: Firestore, r: CallRequest, now: Date): Promise<RequestDeletionResult> {
  const { uid, type, target } = targetOf(r);
  if (now.getTime() - (r.auth!.token.auth_time ?? 0) * 1000 > RECENT_SIGN_IN_MS) return { status: "reauth" };
  const ref = requestRef(db, type, target);
  return db.runTransaction<RequestDeletionResult>(async (tx) => {
    const waiting = ["pending", "approved"].includes((await tx.get(ref)).get("status") as string);
    if (type === "household") {
      await requireOwner(db, tx, uid, target);
      if (waiting) return { status: "requested" };
      tx.set(ref, newRequest(type, target, uid, now));
      tx.update(db.doc(`households/${target}`), { deletionRequestedAt: Timestamp.fromDate(now) });
      return { status: "requested" };
    }
    if (waiting) return { status: "requested" };
    const profile = await tx.get(db.doc(`users/${uid}`));
    if (!profile.exists) throw new HttpsError("failed-precondition", "No account to delete.");
    const owned = await tx.get(db.collection("households").where("ownerUid", "==", uid));
    for (const home of owned.docs) if ((await tx.get(home.ref.collection("members").limit(2))).docs.some((m) => m.id !== uid)) return { status: "must_transfer" };
    // Nobody may join a household that goes with its owner.
    const invites = (await Promise.all(owned.docs.map((h) => waitingInvites(db, tx, h.id)))).flatMap((s) => s.docs);
    await parkIn(db, tx, uid, "deletion");
    invites.forEach((d) => tx.delete(d.ref));
    tx.set(ref, newRequest(type, target, uid, now));
    tx.update(profile.ref, { deletionRequestedAt: Timestamp.fromDate(now) });
    return { status: "requested" };
  });
}

/** Withdraws a waiting request, and opens the account again. Asking twice gives the same answer. */
export async function cancelDeletion(db: Firestore, r: CallRequest, now: Date): Promise<CancelDeletionResult> {
  const { uid, type, target } = targetOf(r);
  const ref = requestRef(db, type, target);
  return db.runTransaction<CancelDeletionResult>(async (tx) => {
    if (type === "household") await requireOwner(db, tx, uid, target);
    const status = (await tx.get(ref)).get("status");
    if (status !== "pending") return { status: status === "cancelled" ? "cancelled" : "too_late" };
    if (type === "account") await restoreIn(db, tx, uid, "deletion");
    tx.update(ref, { status: "cancelled", decidedBy: uid, decidedAt: Timestamp.fromDate(now) });
    tx.update(db.doc(type === "account" ? `users/${uid}` : `households/${target}`), { deletionRequestedAt: FieldValue.delete() });
    return { status: "cancelled" };
  });
}

async function deleteAll(db: Firestore, q: Query): Promise<void> {
  for (;;) {
    const snap = await q.limit(400).get();
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    if (snap.size < 400) return;
  }
}

/**
 * Deletes a household with everything in it. It is marked first, so that nobody joins or returns meanwhile. Then access
 * ends, the files go, and its document is the last: a repeated run finds the household by it.
 */
async function deleteHousehold(db: Firestore, deps: AdminDeps, hid: string): Promise<void> {
  const ref = db.doc(`households/${hid}`);
  await db.runTransaction(async (tx) => { if ((await tx.get(ref)).exists) tx.update(ref, { closing: true }); });
  for (const m of (await ref.collection("members").get()).docs) await db.runTransaction((tx) => dropMember(db, tx, hid, m.id));
  await deps.bucket.deleteFiles({ prefix: `households/${hid}/` });
  await deleteAll(db, db.collection("invites").where("householdId", "==", hid));
  await deleteAll(db, db.collection("outbox").where("householdId", "==", hid));
  // Not recursiveDelete(ref): when that fails halfway it may already have deleted the document itself.
  for (const collection of await ref.listCollections()) await db.recursiveDelete(collection);
  await ref.delete();
  const request = requestRef(db, "household", hid); // still waiting when the household went with its owner's account
  if ((await request.get()).get("status") === "pending") await request.update({ status: "completed" });
}

/** Deletes an account with its own households. Items it added to other people's households stay there. */
async function deleteAccount(db: Firestore, deps: AdminDeps, uid: string): Promise<void> {
  const account = await deps.auth.get(uid);
  await deps.auth.setDisabled(uid, true);
  if (account?.email) await db.doc(`allowlist/${allowlistId(account.email)}`).delete();
  for (const home of (await db.collection("households").where("ownerUid", "==", uid).get()).docs) {
    const heir = (await home.ref.collection("members").orderBy("joinedAt").get()).docs.find((m) => m.id !== uid);
    if (!heir) { await deleteHousehold(db, deps, home.id); continue; }
    // Cannot happen through the app, but other people's data must never go with this account.
    await db.runTransaction(async (tx) => {
      withdrawDeletion(tx, home.ref, await tx.get(requestRef(db, "household", home.id)), heir.id);
      tx.update(home.ref, { ownerUid: heir.id });
      tx.update(heir.ref, { role: "owner" });
    });
  }
  await deleteAll(db, db.collectionGroup("members").where("uid", "==", uid));
  await deleteAll(db, db.collection("errorReports").where("uid", "==", uid));
  await deleteAll(db, db.collection("outbox").where("uid", "==", uid));
  await db.recursiveDelete(db.doc(`users/${uid}`));
  await parkedRef(db, uid).delete();
  await deps.auth.remove(uid);
}

/** Carries out an approved request. On failure it stays approved, with the reason, for the next run. */
async function carryOut(db: Firestore, deps: AdminDeps, request: DocumentSnapshot): Promise<"completed" | "approved"> {
  const target = request.get("targetId") as string;
  try {
    await (request.get("type") === "account" ? deleteAccount : deleteHousehold)(db, deps, target);
    await request.ref.update({ status: "completed", problem: null });
    return "completed";
  } catch (e) {
    logger.error(`deletion ${request.id} stopped`, e);
    await request.ref.update({ problem: codeOf(e) });
    return "approved";
  }
}

/** Approves a waiting request and carries it out. A request that was cancelled or completed only returns its status. */
export async function approve(db: Firestore, deps: AdminDeps, id: string, adminUid: string, now: Date): Promise<AdminActions["approve"]["out"]> {
  const ref = db.doc(`deletionRequests/${id}`);
  const before = await db.runTransaction(async (tx) => {
    const request = await tx.get(ref);
    if (!request.exists) throw new HttpsError("not-found", "No such request.");
    if (request.get("type") === "account" && request.get("targetId") === adminUid) return "own_account";
    if (request.get("status") === "pending") tx.update(ref, { status: "approved", decidedBy: adminUid, decidedAt: Timestamp.fromDate(now) });
    return request.get("status") as string;
  });
  if (before === "own_account" || before === "cancelled" || before === "completed") return { status: before };
  return { status: await carryOut(db, deps, await ref.get()) };
}

/** Finishes approved deletions that stopped halfway. */
export async function continueDeletions(db: Firestore, deps: AdminDeps): Promise<void> {
  for (const request of (await db.collection("deletionRequests").where("status", "==", "approved").get()).docs) await carryOut(db, deps, request);
}

const MAIL: Record<Locale, { subject: string; text(days: number, url: string): string }> = {
  en: {
    subject: "ShelvX: a deletion request is waiting",
    text: (days, url) => `A deletion request ${days === 0 ? "was made today" : days === 1 ? "has been waiting for 1 day" : `has been waiting for ${days} days`}. Every request must be handled within 30 days.\n\n${url}`,
  },
  he: {
    subject: "ShelvX: בקשת מחיקה ממתינה",
    text: (days, url) => `בקשת מחיקה ממתינה ${days === 0 ? "מהיום" : days === 1 ? "יום אחד" : `${days} ימים`}. צריך לטפל בכל בקשה תוך 30 ימים.\n\n${url}`,
  },
};

/** Mails the administrators about waiting requests: at once, and after 7 and 21 days. Says nothing about the person. */
export async function remindAdmins(db: Firestore, deps: AdminDeps, now: Date): Promise<void> {
  const pending = await db.collection("deletionRequests").where("status", "==", "pending").get();
  for (const { ref } of pending.docs) {
    // Claimed first, so that two runs do not both send; given back when no mail went out.
    const claim = await db.runTransaction(async (tx) => {
      const d = await tx.get(ref);
      const days = Math.floor((now.getTime() - (d.get("requestedAt") as Timestamp).toMillis()) / DAY_MS);
      const due = REMINDER_DAYS.filter((r) => days >= r).length;
      const reminded = d.get("reminded") as number;
      if (d.get("status") !== "pending" || due <= reminded) return null;
      tx.update(ref, { reminded: due });
      return { days, reminded };
    });
    if (!claim) continue;
    let sent = 0;
    const admins = await deps.accounts((await db.collection("admins").get()).docs.map((d) => d.id));
    for (const [uid, { email }] of admins) {
      if (!email) continue;
      const locale = (await db.doc(`users/${uid}`).get()).get("locale") as unknown;
      const mail = MAIL[isLocale(locale) ? locale : "en"];
      try { await deps.mail.send({ to: email, subject: mail.subject, text: mail.text(claim.days, `${deps.appUrl}/admin/deletions`) }); sent++; }
      catch (e) { logger.error(`deletion reminder failed: ${codeOf(e)}`); }
    }
    if (sent === 0) await ref.update({ reminded: claim.reminded });
  }
}
