/** Building blocks shared by account setup, invitations and member management. */
import { createHash } from "node:crypto";
import { FieldValue, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { isLocale, normalizeEmail, type BootstrapRequest, type Locale } from "@shelvx/shared";

const HOUSEHOLD_NAMES: Record<Locale, string> = { he: "הבית שלי", en: "My home" };

/** Minimal shape of a callable request (compatible with firebase-functions' CallableRequest). */
export interface CallRequest {
  auth?: { uid: string; token: { email?: string; email_verified?: boolean; admin?: unknown; auth_time?: number; firebase?: { sign_in_provider?: string } } } | undefined;
  data: unknown;
}
/** The caller of a setup or an invitation. */
export interface Caller { uid: string; email: string; emailVerified: boolean }

/** Allowlist document id: SHA-256 hex of the normalized email. */
export function allowlistId(email: string): string {
  return createHash("sha256").update(normalizeEmail(email)).digest("hex");
}

/** Returns the time zone if the runtime knows it, else "UTC". */
function safeTimeZone(tz: string): string {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** Adds the writes of a new household owned by `uid` to the transaction and returns its id. */
export function createHousehold(db: Firestore, tx: Transaction, uid: string, who: BootstrapRequest): string {
  const ref = db.collection("households").doc();
  tx.set(ref, {
    name: HOUSEHOLD_NAMES[who.locale] ?? HOUSEHOLD_NAMES.en, ownerUid: uid, timeZone: safeTimeZone(who.timeZone),
    createdAt: FieldValue.serverTimestamp(), country: null, plan: "free",
  });
  addMember(tx, ref, uid, "owner", who.displayName);
  return ref.id;
}

/** Adds a membership document to the transaction. */
export function addMember(tx: Transaction, household: DocumentReference, uid: string, role: "owner" | "member", displayName: string): void {
  tx.set(household.collection("members").doc(uid), { uid, role, displayName, joinedAt: FieldValue.serverTimestamp() });
}

/** Adds a new user's profile to the transaction. */
export function createProfile(db: Firestore, tx: Transaction, uid: string, who: BootstrapRequest, activeHouseholdId: string): void {
  tx.set(db.doc(`users/${uid}`), {
    displayName: who.displayName, locale: who.locale, activeHouseholdId,
    pushEnabled: false, emailEnabled: true,
    marketingOptIn: { granted: false, changedAt: null, textVersion: "" },
  });
}

/** The signed-in caller's uid, or `unauthenticated`. */
export function requireUid(request: CallRequest): string {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  return request.auth.uid;
}

/** The signed-in caller with an email address. Throws `HttpsError` when there is none. */
export function requireCaller(request: CallRequest): Caller {
  const uid = requireUid(request);
  const { email, email_verified } = request.auth!.token;
  if (!email) throw new HttpsError("invalid-argument", "The account has no email address.");
  return { uid, email, emailVerified: email_verified === true };
}

/** Validates the name, language and time zone sent by a new account. */
export function parseSetup(raw: unknown): BootstrapRequest {
  const data = (raw ?? {}) as Record<string, unknown>;
  const displayName = typeof data.displayName === "string" ? data.displayName.trim() : "";
  if (displayName.length < 1 || displayName.length > 80) {
    throw new HttpsError("invalid-argument", "displayName must be 1-80 characters.");
  }
  if (!isLocale(data.locale)) throw new HttpsError("invalid-argument", "Unsupported locale.");
  return { displayName, locale: data.locale, timeZone: typeof data.timeZone === "string" ? data.timeZone : "UTC" };
}

/** Reads a document id from request data: no slashes, 1-128 characters. */
export function requireId(raw: unknown, field: string): string {
  const v = ((raw ?? {}) as Record<string, unknown>)[field];
  if (typeof v !== "string" || v.length < 1 || v.length > 128 || v.includes("/")) throw new HttpsError("invalid-argument", `Bad ${field}.`);
  return v;
}
