import { createHash, randomUUID } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { Timestamp, getFirestore } from "firebase-admin/firestore";
import { normalizeEmail } from "@shelvx/shared";

const PROJECT = "demo-shelvx";

/** Admin SDK handles. Refuses to run unless pointed at the local emulators and project `demo-shelvx`. */
function admin() {
  const project = process.env.GCLOUD_PROJECT ?? process.env.FIREBASE_PROJECT_ID ?? PROJECT;
  if (project !== PROJECT || !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error(`seed refuses to run outside the ${PROJECT} emulators`);
  }
  if (getApps().length === 0) initializeApp({ projectId: PROJECT });
  return { auth: getAuth(), db: getFirestore() };
}

/** A unique address for one test. */
export const uniqueEmail = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}@example.test`;

/** Adds an email to the beta allowlist (same hash as the `bootstrapUser` function). */
export async function invite(email: string): Promise<void> {
  const id = createHash("sha256").update(normalizeEmail(email)).digest("hex");
  await admin().db.doc(`allowlist/${id}`).set({ email, addedBy: "e2e", addedAt: Timestamp.now() });
}

/** Creates an Auth user directly (no setup yet). */
export async function createAuthUser(email: string, password: string): Promise<string> {
  return (await admin().auth.createUser({ email, password, emailVerified: true })).uid;
}

/** Marks an account's email as verified (what clicking the emailed link does). */
export async function verifyEmail(email: string): Promise<void> {
  const { auth } = admin();
  await auth.updateUser((await auth.getUserByEmail(email)).uid, { emailVerified: true });
}

/** Uid for an email, or null. */
export async function uidOf(email: string): Promise<string | null> {
  try { return (await admin().auth.getUserByEmail(email)).uid; } catch { return null; }
}

/** Whether `users/{uid}` exists. */
export async function userDocExists(uid: string): Promise<boolean> {
  return (await admin().db.doc(`users/${uid}`).get()).exists;
}

/** Number of households owned by `uid`. */
export async function householdCountOwnedBy(uid: string): Promise<number> {
  return (await admin().db.collection("households").where("ownerUid", "==", uid).get()).size;
}
