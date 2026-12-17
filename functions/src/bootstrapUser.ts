import { createHash } from "node:crypto";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { isLocale, normalizeEmail, type BootstrapRequest, type BootstrapResult } from "@shelvx/shared";

const HOUSEHOLD_NAMES = { he: "הבית שלי", en: "My home" } as const;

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

/**
 * Creates the profile and personal household for an invited user, in one transaction.
 * Idempotent: an existing profile is returned as-is (even if the allowlist entry was removed later).
 * Uninvited users get `not_invited` and nothing is written.
 */
export async function bootstrap(
  db: Firestore,
  user: { uid: string; email: string; emailVerified: boolean },
  req: BootstrapRequest,
): Promise<BootstrapResult> {
  const userRef = db.doc(`users/${user.uid}`);
  const inviteRef = db.doc(`allowlist/${allowlistId(user.email)}`);
  return db.runTransaction(async (tx) => {
    const existing = await tx.get(userRef);
    if (existing.exists) {
      return { status: "ready", activeHouseholdId: existing.get("activeHouseholdId") as string };
    }
    // An unverified address must not claim an allowlist entry (anyone can type someone else's email).
    // Checked before the allowlist so unverified callers learn nothing about who is invited.
    if (!user.emailVerified) return { status: "verify_email" };
    if (!(await tx.get(inviteRef)).exists) return { status: "not_invited" };

    const homeRef = db.collection("households").doc();
    tx.set(homeRef, {
      name: HOUSEHOLD_NAMES[req.locale], ownerUid: user.uid, timeZone: safeTimeZone(req.timeZone),
      createdAt: FieldValue.serverTimestamp(), country: null, plan: "free",
    });
    tx.set(homeRef.collection("members").doc(user.uid), {
      uid: user.uid, role: "owner", displayName: req.displayName, joinedAt: FieldValue.serverTimestamp(),
    });
    tx.set(userRef, {
      displayName: req.displayName, locale: req.locale, activeHouseholdId: homeRef.id,
      pushEnabled: false, emailEnabled: true,
      marketingOptIn: { granted: false, changedAt: null, textVersion: "" },
    });
    return { status: "ready", activeHouseholdId: homeRef.id };
  });
}

/** Minimal shape of a callable request (compatible with firebase-functions' CallableRequest). */
export interface CallRequest {
  auth?: { uid: string; token: { email?: string; email_verified?: boolean } } | undefined;
  data: unknown;
}

/** Validates a callable request and runs `bootstrap`. Throws `HttpsError` on bad input. */
export async function handleBootstrapCall(db: Firestore, request: CallRequest): Promise<BootstrapResult> {
  const { auth } = request;
  if (!auth) throw new HttpsError("unauthenticated", "Sign in first.");
  const email = auth.token.email;
  if (!email) throw new HttpsError("invalid-argument", "The account has no email address.");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const displayName = typeof data.displayName === "string" ? data.displayName.trim() : "";
  if (displayName.length < 1 || displayName.length > 80) {
    throw new HttpsError("invalid-argument", "displayName must be 1-80 characters.");
  }
  if (!isLocale(data.locale)) throw new HttpsError("invalid-argument", "Unsupported locale.");
  const timeZone = typeof data.timeZone === "string" ? data.timeZone : "UTC";
  return bootstrap(db, { uid: auth.uid, email, emailVerified: auth.token.email_verified === true }, { displayName, locale: data.locale, timeZone });
}

/** Callable `bootstrapUser` (us-east1): sets up an invited user's profile and household. */
export const bootstrapUser = onCall({ region: "us-east1" }, (request) =>
  handleBootstrapCall(getFirestore(), request),
);
