/** The `admin`, `requestDeletion` and `cancelDeletion` callables, connected to the real services. */
import { getAuth, type UserRecord } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { logger } from "firebase-functions";
import { onCall } from "firebase-functions/v2/https";
import { alertDeps } from "../alerts";
import { cancelDeletion as cancel, remindAdmins, requestDeletion as request } from "../deletions";
import { runAdmin, type AdminDeps, type AuthAccount } from "./run";

const toAccount = (u: UserRecord): AuthAccount => ({
  uid: u.uid, email: u.email ?? null, emailVerified: u.emailVerified, disabled: u.disabled, admin: u.customClaims?.admin === true,
  hasPassword: u.providerData.some((p) => p.providerId === "password"),
  createdAtMs: Date.parse(u.metadata.creationTime), lastSignInAtMs: u.metadata.lastSignInTime ? Date.parse(u.metadata.lastSignInTime) : null,
});
/** Runs an Auth call; an account that does not exist (any more) gives `missing`. */
const unlessMissing = <T, M>(work: Promise<T>, missing: M): Promise<T | M> =>
  work.catch((e: { code?: string }) => { if (e.code === "auth/user-not-found") return missing; throw e; });

/** Services for the current environment. */
export function adminDeps(): AdminDeps {
  const auth = getAuth();
  const bucket = getStorage().bucket();
  return {
    ...alertDeps(),
    emulated: process.env.FUNCTIONS_EMULATOR === "true",
    auth: {
      get: (uid) => unlessMissing(auth.getUser(uid).then(toAccount), null),
      page: async (next) => { const p = await auth.listUsers(1000, next); return { users: p.users.map(toAccount), next: p.pageToken }; },
      setDisabled: async (uid, disabled) => {
        await unlessMissing(auth.updateUser(uid, { disabled }), null);
        if (disabled) await unlessMissing(auth.revokeRefreshTokens(uid), null);
      },
      remove: (uid) => unlessMissing(auth.deleteUser(uid), undefined),
      link: (kind, email) => (kind === "reset" ? auth.generatePasswordResetLink(email) : auth.generateEmailVerificationLink(email)),
    },
    bucket: {
      deleteFiles: (query) => bucket.deleteFiles(query),
      sizes: async (prefix) => (await bucket.getFiles({ prefix }))[0].map((f) => Number(f.metadata.size ?? 0)),
    },
  };
}

const options = { region: "us-east1" };
/** Callable `admin`: `{ action, ...input }` (administrators; see `AdminActions`). Long limit: an approval deletes files. */
export const admin = onCall({ ...options, timeoutSeconds: 540 }, (r) => runAdmin(getFirestore(), adminDeps(), r, new Date()));
/** Callable `requestDeletion`: `DeletionInput -> RequestDeletionResult`. */
export const requestDeletion = onCall(options, async (r) => {
  const result = await request(getFirestore(), r, new Date());
  if (result.status === "requested") {
    // The hourly job sends it when this fails.
    try { await remindAdmins(getFirestore(), adminDeps(), new Date()); } catch (e) { logger.error("deletion reminder failed", e); }
  }
  return result;
});
/** Callable `cancelDeletion`: `DeletionInput -> CancelDeletionResult`. */
export const cancelDeletion = onCall(options, (r) => cancel(getFirestore(), r, new Date()));
