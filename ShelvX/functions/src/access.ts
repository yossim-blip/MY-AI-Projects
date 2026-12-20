/**
 * Suspended access. While an account is suspended or waits for deletion, its memberships are kept in `parked/{uid}`
 * instead of in the households. Every Firestore and Storage rule asks for a membership, so access ends at once, also for
 * a token that is still valid, and the person's devices wipe themselves.
 */
import type { DocumentReference, DocumentSnapshot, Firestore, Timestamp, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import type { Locale } from "@shelvx/shared";
import { createHousehold } from "./accounts";

/** Why access is closed. It opens again only when no reason is left. */
export type ParkReason = "suspended" | "deletion";
interface Parked { reasons: ParkReason[]; timeZone: string; memberships: { householdId: string; joinedAt: Timestamp }[] }

/** The document that holds a person's memberships while access is closed. */
export const parkedRef = (db: Firestore, uid: string): DocumentReference => db.doc(`parked/${uid}`);

/** Whether people may still join or return to a household: not once its deletion has begun (`deletions.ts`). */
export const isOpen = (home: DocumentSnapshot): boolean => home.exists && home.get("closing") !== true;

/**
 * Throws `permission-denied` for a person whose access is closed or whose account was deleted: their token may still
 * work for up to an hour. For the callables that would otherwise create something for them.
 */
export async function requireOpenAccount(db: Firestore, tx: Transaction, uid: string): Promise<void> {
  const [parked, deletion] = await Promise.all([tx.get(parkedRef(db, uid)), tx.get(db.doc(`deletionRequests/account_${uid}`))]);
  if (parked.exists || ["approved", "completed"].includes(deletion.get("status") as string)) throw new HttpsError("permission-denied", "The account is closed.");
}

/** Forgets a membership of a person whose access is closed. `parked` was read in the same transaction. */
export function forgetParked(tx: Transaction, parked: DocumentSnapshot, hid: string): void {
  if (!parked.exists) return;
  tx.update(parked.ref, { memberships: (parked.data() as Parked).memberships.filter((m) => m.householdId !== hid) });
}

/** Closes access, in the caller's transaction. Reads first: call it before the transaction's own writes. */
export async function parkIn(db: Firestore, tx: Transaction, uid: string, reason: ParkReason): Promise<void> {
  const [parked, current, profile] = await Promise.all([
    tx.get(parkedRef(db, uid)), tx.get(db.collectionGroup("members").where("uid", "==", uid)), tx.get(db.doc(`users/${uid}`)),
  ]);
  const before = parked.data() as Parked | undefined;
  const active = profile.get("activeHouseholdId") as string | undefined;
  const home = active ? await tx.get(db.doc(`households/${active}`)) : undefined;
  const memberships = current.docs.map((d) => ({ householdId: d.ref.parent.parent!.id, joinedAt: d.get("joinedAt") as Timestamp }));
  const next: Parked = {
    reasons: [...new Set([...(before?.reasons ?? []), reason])],
    timeZone: before?.timeZone ?? (home?.get("timeZone") as string | undefined) ?? "UTC",
    memberships: [...(before?.memberships ?? []), ...memberships],
  };
  tx.set(parked.ref, next);
  current.docs.forEach((d) => tx.delete(d.ref));
}

/**
 * Withdraws one reason, in the caller's transaction; with none left, the memberships return. Households deleted meanwhile
 * (or being deleted) are skipped, and a person left with none gets a new one. Reads first, like `parkIn`.
 */
export async function restoreIn(db: Firestore, tx: Transaction, uid: string, reason: ParkReason): Promise<void> {
  const parked = await tx.get(parkedRef(db, uid));
  if (!parked.exists) return;
  const { reasons, timeZone, memberships } = parked.data() as Parked;
  const left = reasons.filter((r) => r !== reason);
  if (left.length > 0) { tx.update(parked.ref, { reasons: left }); return; }
  const userRef = db.doc(`users/${uid}`);
  const [profile, ...homes] = await tx.getAll(userRef, ...memberships.map((m) => db.doc(`households/${m.householdId}`)));

  tx.delete(parked.ref);
  if (!profile!.exists) return;
  const displayName = profile!.get("displayName") as string;
  const alive = homes.flatMap((h, i) => (isOpen(h) ? [{ home: h, joinedAt: memberships[i]!.joinedAt }] : []));
  for (const { home, joinedAt } of alive) {
    tx.set(home.ref.collection("members").doc(uid), { uid, role: home.get("ownerUid") === uid ? "owner" : "member", displayName, joinedAt });
  }
  if (alive.some((a) => a.home.id === profile!.get("activeHouseholdId"))) return;
  const next = alive[0]?.home.id ?? createHousehold(db, tx, uid, { displayName, locale: profile!.get("locale") as Locale, timeZone });
  tx.update(userRef, { activeHouseholdId: next });
}

/** Closes access in a transaction of its own. */
export const park = (db: Firestore, uid: string, reason: ParkReason) => db.runTransaction((tx) => parkIn(db, tx, uid, reason));
/** Withdraws a reason in a transaction of its own. */
export const restore = (db: Firestore, uid: string, reason: ParkReason) => db.runTransaction((tx) => restoreIn(db, tx, uid, reason));
