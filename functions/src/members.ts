/** Member management: remove, leave and hand over ownership. Each runs in one transaction. */
import { FieldValue, getFirestore, type DocumentReference, type DocumentSnapshot, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import type { LeaveResult, Locale, TransferResult } from "@shelvx/shared";
import { forgetParked, parkedRef } from "./access";
import { createHousehold, requireId, requireUid, type CallRequest } from "./accounts";
import { requireOwner, waitingInvites } from "./invites";

/**
 * Removes a membership. If the household was the person's active one, another of their households becomes active,
 * the one joined first; with none left they get a new empty one. All reads come before the writes.
 */
export async function dropMember(db: Firestore, tx: Transaction, hid: string, uid: string): Promise<void> {
  const memberRef = db.doc(`households/${hid}/members/${uid}`);
  const userRef = db.doc(`users/${uid}`);
  const [member, profile, all] = await Promise.all([
    tx.get(memberRef), tx.get(userRef), tx.get(db.collectionGroup("members").where("uid", "==", uid)),
  ]);
  if (!member.exists) return;
  const others = all.docs.filter((d) => d.ref.path !== memberRef.path)
    .sort((a, b) => a.get("joinedAt").toMillis() - b.get("joinedAt").toMillis())
    .map((d) => d.ref.parent.parent!.id);
  const home = await tx.get(db.doc(`households/${hid}`));

  tx.delete(memberRef);
  if (!profile.exists) return;
  const active = profile.get("activeHouseholdId") as string;
  if (active !== hid && others.includes(active)) return;
  const next = others[0] ?? createHousehold(db, tx, uid, {
    displayName: profile.get("displayName") as string, locale: profile.get("locale") as Locale, timeZone: (home.get("timeZone") as string | undefined) ?? "UTC",
  });
  tx.update(userRef, { activeHouseholdId: next });
}

/** Removes another member (owner only). Removing someone who is already gone changes nothing. */
export async function remove(db: Firestore, caller: string, hid: string, uid: string): Promise<void> {
  await db.runTransaction(async (tx) => {
    await requireOwner(db, tx, caller, hid);
    if (uid === caller) throw new HttpsError("failed-precondition", "The owner cannot remove themself.");
    const parked = await tx.get(parkedRef(db, uid)); // access closed for now: they must not come back later
    await dropMember(db, tx, hid, uid);
    forgetParked(tx, parked, hid);
  });
}

/** Leaves a household. The owner must hand over first, and a sole owner cannot leave (the household would be orphaned). */
export async function leave(db: Firestore, uid: string, hid: string): Promise<LeaveResult> {
  return db.runTransaction<LeaveResult>(async (tx) => {
    const home = await tx.get(db.doc(`households/${hid}`));
    if (home.exists && home.get("ownerUid") === uid) {
      const some = await tx.get(home.ref.collection("members").limit(2));
      return { status: some.size > 1 ? "must_transfer" : "sole_owner" };
    }
    await dropMember(db, tx, hid, uid);
    return { status: "left" };
  });
}

/** Cancels a waiting deletion of a household that gets a new owner: the former owner's wish does not bind them. */
export function withdrawDeletion(tx: Transaction, home: DocumentReference, deletion: DocumentSnapshot, by: string): void {
  if (deletion.get("status") !== "pending") return;
  tx.update(deletion.ref, { status: "cancelled", decidedBy: by, decidedAt: FieldValue.serverTimestamp() });
  tx.update(home, { deletionRequestedAt: FieldValue.delete() });
}

/** Hands the household to another member. Waiting invitations are cancelled: their links were the former owner's. */
export async function transfer(db: Firestore, caller: string, hid: string, uid: string): Promise<TransferResult> {
  const home = db.doc(`households/${hid}`);
  return db.runTransaction<TransferResult>(async (tx) => {
    await requireOwner(db, tx, caller, hid);
    if (uid === caller) throw new HttpsError("failed-precondition", "Already the owner.");
    const next = await tx.get(home.collection("members").doc(uid));
    if (!next.exists) return { status: "not_member" };
    const invites = await waitingInvites(db, tx, hid);
    const deletion = await tx.get(db.doc(`deletionRequests/household_${hid}`));
    if (deletion.get("status") === "approved") throw new HttpsError("failed-precondition", "The household is being deleted.");
    withdrawDeletion(tx, home, deletion, caller);
    tx.update(home, { ownerUid: uid });
    tx.update(next.ref, { role: "owner" });
    tx.update(home.collection("members").doc(caller), { role: "member" });
    invites.docs.forEach((d) => tx.delete(d.ref));
    return { status: "transferred" };
  });
}

/** Validates and runs `remove`. */
export async function handleRemoveMemberCall(db: Firestore, r: CallRequest): Promise<{ status: "removed" }> {
  await remove(db, requireUid(r), requireId(r.data, "householdId"), requireId(r.data, "uid"));
  return { status: "removed" };
}

const options = { region: "us-east1" };
/** Callable `removeMember`: `{ householdId, uid }` (owner). */
export const removeMember = onCall(options, (r) => handleRemoveMemberCall(getFirestore(), r));
/** Callable `leaveHousehold`: `{ householdId } -> LeaveResult`. */
export const leaveHousehold = onCall(options, async (r) => leave(getFirestore(), requireUid(r), requireId(r.data, "householdId")));
/** Callable `transferOwnership`: `{ householdId, uid } -> TransferResult` (owner). */
export const transferOwnership = onCall(options, async (r) => transfer(getFirestore(), requireUid(r), requireId(r.data, "householdId"), requireId(r.data, "uid")));
