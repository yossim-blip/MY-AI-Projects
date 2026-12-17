/**
 * Household invitations: one-time links that work for seven days. Only the SHA-256 of the code is stored, as the
 * document id, so reading the database does not reveal a usable link. Clients cannot read `invites` at all.
 */
import { createHash, randomBytes } from "node:crypto";
import { FieldValue, Timestamp, getFirestore, type DocumentSnapshot, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import {
  INVITE_DAYS, MAX_PENDING_INVITES, isInviteToken, normalizeEmail,
  type AcceptInviteResult, type BootstrapRequest, type CreateInviteResult, type InviteProblem, type PendingInvite, type PreviewInviteResult,
} from "@shelvx/shared";
import {
  addMember, allowlistId, createHousehold, createProfile, parseSetup, requireCaller, requireId, requireUid, type CallRequest, type Caller,
} from "./accounts";
import { parkedRef } from "./access";
import { isSaving } from "./savings";

const DAY_MS = 86_400_000;
/** Expired invitations are kept this long, so an old link still says "expired" rather than "invalid". */
const KEEP_EXPIRED_DAYS = 30;

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const unused = (db: Firestore, hid: string) => db.collection("invites").where("householdId", "==", hid).where("usedAt", "==", null);

/** Throws `permission-denied` unless `uid` owns the household right now and their access is open (read inside the transaction). */
export async function requireOwner(db: Firestore, tx: Transaction, uid: string, hid: string): Promise<void> {
  const home = await tx.get(db.doc(`households/${hid}`));
  const member = await tx.get(home.ref.collection("members").doc(uid)); // missing while the account is suspended
  if (!home.exists || home.get("ownerUid") !== uid || !member.exists) throw new HttpsError("permission-denied", "Only the owner can do this.");
}

/** Invitations that were not used yet (including expired ones), read inside the transaction. */
export const waitingInvites = (db: Firestore, tx: Transaction, hid: string) => tx.get(unused(db, hid));

/** Creates an invitation. The code is in the result and nowhere else. */
export async function create(db: Firestore, uid: string, hid: string, now: Date): Promise<CreateInviteResult> {
  const token = randomBytes(32).toString("base64url");
  const id = hashOf(token);
  const expiresAtMs = now.getTime() + INVITE_DAYS * DAY_MS;
  return db.runTransaction(async (tx) => {
    await requireOwner(db, tx, uid, hid);
    const waiting = (await tx.get(unused(db, hid))).docs.filter((d) => !isExpired(d, now));
    if (waiting.length >= MAX_PENDING_INVITES) return { status: "too_many" };
    tx.create(db.doc(`invites/${id}`), {
      householdId: hid, createdBy: uid, createdAt: Timestamp.fromDate(now), expiresAt: Timestamp.fromMillis(expiresAtMs), usedAt: null,
    });
    return { status: "created", token, id, expiresAtMs };
  });
}

const isExpired = (d: DocumentSnapshot, now: Date) => (d.get("expiresAt") as Timestamp).toMillis() <= now.getTime();

/** Waiting invitations of a household, newest first. */
export async function list(db: Firestore, uid: string, hid: string, now: Date): Promise<PendingInvite[]> {
  return db.runTransaction(async (tx) => {
    await requireOwner(db, tx, uid, hid);
    return (await tx.get(unused(db, hid))).docs.filter((d) => !isExpired(d, now))
      .map((d) => ({ id: d.id, createdAtMs: (d.get("createdAt") as Timestamp).toMillis(), expiresAtMs: (d.get("expiresAt") as Timestamp).toMillis() }))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, { readOnly: true });
}

/** Cancels a waiting invitation. Cancelling a missing or used one changes nothing. */
export async function revoke(db: Firestore, uid: string, hid: string, inviteId: string): Promise<void> {
  const ref = db.doc(`invites/${inviteId}`);
  await db.runTransaction(async (tx) => {
    await requireOwner(db, tx, uid, hid);
    const invite = await tx.get(ref);
    if (!invite.exists) return;
    if (invite.get("householdId") !== hid) throw new HttpsError("permission-denied", "Not an invitation of this household.");
    if (invite.get("usedAt") === null) tx.delete(ref);
  });
}

/** The invitation and its household, or why it cannot be used. Membership is checked by the callers, before `problem`. */
async function look(db: Firestore, tx: Transaction, uid: string, token: unknown, now: Date) {
  if (!isInviteToken(token)) return null;
  const invite = await tx.get(db.doc(`invites/${hashOf(token)}`));
  if (!invite.exists) return null;
  const household = await tx.get(db.doc(`households/${invite.get("householdId") as string}`));
  if (!household.exists) return null;
  const member = (await tx.get(household.ref.collection("members").doc(uid))).exists;
  const problem: InviteProblem | null = invite.get("usedAt") !== null ? "used" : isExpired(invite, now) ? "expired" : null;
  return { invite, household, member, problem };
}

/** What the invited person sees before accepting: the household's name and who invited them. */
export async function preview(db: Firestore, uid: string, token: unknown, now: Date): Promise<PreviewInviteResult> {
  return db.runTransaction<PreviewInviteResult>(async (tx) => {
    const found = await look(db, tx, uid, token, now);
    if (!found) return { status: "invalid" };
    const householdName = found.household.get("name") as string;
    if (found.member) return { status: "already_member", householdId: found.household.id, householdName };
    if (found.problem) return { status: found.problem };
    const inviter = await tx.get(found.household.ref.collection("members").doc(found.invite.get("createdBy") as string));
    return { status: "valid", householdName, inviterName: (inviter.get("displayName") as string | undefined) ?? "" };
  }, { readOnly: true });
}

/**
 * Uses an invitation, in one transaction: marks it used, adds the membership and makes the household active.
 * A person with no profile also gets one, with a personal household and a place on the beta allowlist.
 * A current member gets `already_member` and the invitation stays usable, so repeating a call after a lost
 * answer is safe, while a person removed later cannot return with the same link.
 */
export async function accept(db: Firestore, user: Caller, token: unknown, who: BootstrapRequest, now: Date): Promise<AcceptInviteResult> {
  const userRef = db.doc(`users/${user.uid}`);
  return db.runTransaction<AcceptInviteResult>(async (tx) => {
    const found = await look(db, tx, user.uid, token, now);
    if (!found) return { status: "invalid" };
    const householdId = found.household.id;
    if (found.member) return { status: "already_member", householdId };
    if (found.problem) return { status: found.problem };
    if (!user.emailVerified) return { status: "verify_email" };
    const profile = await tx.get(userRef);
    if ((await tx.get(parkedRef(db, user.uid))).exists) throw new HttpsError("permission-denied", "The account is suspended.");
    if (!profile.exists && await isSaving(db, tx)) return { status: "paused" };

    tx.update(found.invite.ref, { usedAt: FieldValue.serverTimestamp() });
    if (profile.exists) {
      addMember(tx, found.household.ref, user.uid, "member", profile.get("displayName") as string);
      tx.update(userRef, { activeHouseholdId: householdId });
    } else {
      createHousehold(db, tx, user.uid, who);
      createProfile(db, tx, user.uid, who, householdId);
      addMember(tx, found.household.ref, user.uid, "member", who.displayName);
      tx.set(db.doc(`allowlist/${allowlistId(user.email)}`), {
        email: normalizeEmail(user.email), addedBy: found.invite.get("createdBy"), addedAt: FieldValue.serverTimestamp(),
      });
    }
    return { status: "joined", householdId };
  });
}

/** Deletes invitations that expired over 30 days ago. Returns how many. */
export async function purgeInvites(db: Firestore, now: Date): Promise<number> {
  const old = await db.collection("invites").where("expiresAt", "<", Timestamp.fromMillis(now.getTime() - KEEP_EXPIRED_DAYS * DAY_MS)).limit(400).get();
  const batch = db.batch();
  old.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
  return old.size;
}

const tokenOf = (data: unknown) => ((data ?? {}) as Record<string, unknown>).token;
/** Validates and runs `create`. */
export const handleCreateInviteCall = async (db: Firestore, r: CallRequest) => create(db, requireUid(r), requireId(r.data, "householdId"), new Date());
/** Validates and runs `accept`. */
export const handleAcceptInviteCall = async (db: Firestore, r: CallRequest) => accept(db, requireCaller(r), tokenOf(r.data), parseSetup(r.data), new Date());

const options = { region: "us-east1" };
/** Callable `createInvite`: `{ householdId } -> CreateInviteResult` (owner). */
export const createInvite = onCall(options, (r) => handleCreateInviteCall(getFirestore(), r));
/** Callable `listInvites`: `{ householdId } -> PendingInvite[]` (owner). */
export const listInvites = onCall(options, async (r) => list(getFirestore(), requireUid(r), requireId(r.data, "householdId"), new Date()));
/** Callable `revokeInvite`: `{ householdId, inviteId }` (owner). */
export const revokeInvite = onCall(options, async (r) => {
  await revoke(getFirestore(), requireUid(r), requireId(r.data, "householdId"), requireId(r.data, "inviteId"));
  return { status: "revoked" };
});
/** Callable `previewInvite`: `{ token } -> PreviewInviteResult`. */
export const previewInvite = onCall(options, async (r) => preview(getFirestore(), requireUid(r), tokenOf(r.data), new Date()));
/** Callable `acceptInvite`: `{ token, displayName, locale, timeZone } -> AcceptInviteResult`. */
export const acceptInvite = onCall(options, (r) => handleAcceptInviteCall(getFirestore(), r));
