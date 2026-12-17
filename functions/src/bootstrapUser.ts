import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";
import type { BootstrapRequest, BootstrapResult } from "@shelvx/shared";
import { allowlistId, createHousehold, createProfile, parseSetup, requireCaller, type CallRequest, type Caller } from "./accounts";
import { requireOpenAccount } from "./access";
import { isSaving } from "./savings";

/**
 * Creates the profile and personal household for an invited user, in one transaction.
 * Idempotent: an existing profile is returned as-is (even if the allowlist entry was removed later).
 * Uninvited users get `not_invited`, and in savings mode invited ones get `paused`; nothing is written.
 * A person whose account is suspended or deleted is refused.
 */
export async function bootstrap(db: Firestore, user: Caller, req: BootstrapRequest): Promise<BootstrapResult> {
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
    await requireOpenAccount(db, tx, user.uid);
    if (await isSaving(db, tx)) return { status: "paused" };

    const activeHouseholdId = createHousehold(db, tx, user.uid, req);
    createProfile(db, tx, user.uid, req, activeHouseholdId);
    return { status: "ready", activeHouseholdId };
  });
}

/** Validates a callable request and runs `bootstrap`. Throws `HttpsError` on bad input. */
export async function handleBootstrapCall(db: Firestore, request: CallRequest): Promise<BootstrapResult> {
  return bootstrap(db, requireCaller(request), parseSetup(request.data));
}

/** Callable `bootstrapUser` (us-east1): sets up an invited user's profile and household. */
export const bootstrapUser = onCall({ region: "us-east1" }, (request) =>
  handleBootstrapCall(getFirestore(), request),
);
