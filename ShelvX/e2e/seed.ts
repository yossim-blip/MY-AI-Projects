import { createHash, randomUUID } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, Timestamp, getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { normalizeEmail } from "@shelvx/shared";

const PROJECT = "demo-shelvx";

/** Admin SDK handles. Refuses to run unless pointed at the local emulators and project `demo-shelvx`. */
function admin() {
  const project = process.env.GCLOUD_PROJECT ?? process.env.FIREBASE_PROJECT_ID ?? PROJECT;
  if (project !== PROJECT || !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
    throw new Error(`seed refuses to run outside the ${PROJECT} emulators`);
  }
  if (getApps().length === 0) initializeApp({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` });
  return { auth: getAuth(), db: getFirestore(), bucket: getStorage().bucket() };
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

/** Active household id of the user with this email (after setup). */
export async function householdIdOf(email: string): Promise<string> {
  const uid = await uidOf(email);
  const snap = await admin().db.doc(`users/${uid}`).get();
  return snap.get("activeHouseholdId") as string;
}

/** Writes a location with the Admin SDK and returns its id. */
export async function seedLocation(hid: string, name: string, parentId: string | null = null): Promise<string> {
  const ref = admin().db.collection(`households/${hid}/locations`).doc();
  await ref.set({ name, kind: "room", parentId, createdAt: Timestamp.now(), updatedAt: Timestamp.now(), deletedAt: null });
  return ref.id;
}

/**
 * Writes `count` items named `Item 1..count`. Their `updatedAt` values are spread 10 minutes apart in the
 * past, so a later delta sync (cursor minus 60 s) matches only the newest one.
 */
export async function seedItems(hid: string, count: number, locationId: string, uid = "seed"): Promise<void> {
  const { db } = admin();
  const base = Date.now() - count * 600_000;
  for (let i = 0; i < count; i += 400) {
    const batch = db.batch();
    for (let n = i + 1; n <= Math.min(i + 400, count); n++) {
      const at = Timestamp.fromMillis(base + n * 600_000);
      batch.set(db.doc(`households/${hid}/items/seed${n}`), {
        name: `Item ${n}`, description: "", quantity: 1, condition: "good", locationId, category: "tools", brand: "", model: "",
        tags: [], purchaseDate: null, warrantyExpiresOn: null, photo: null, documents: [],
        createdBy: uid, updatedBy: uid, createdAt: at, updatedAt: at, deletedAt: null,
      });
    }
    await batch.commit();
  }
}

/** Edits an item as "another client" would: Admin write with a server `updatedAt`. */
export async function adminUpdateItem(hid: string, id: string, changes: Record<string, unknown>): Promise<void> {
  await admin().db.doc(`households/${hid}/items/${id}`).update({ ...changes, updatedAt: FieldValue.serverTimestamp() });
}

/** Creates a verified user who is a plain member of an existing household (no allowlist needed). */
export async function addMember(hid: string, email: string, password: string, locale: "he" | "en"): Promise<string> {
  const { db } = admin();
  const uid = await createAuthUser(email, password);
  await db.doc(`users/${uid}`).set({
    displayName: "Member", locale, activeHouseholdId: hid, pushEnabled: false, emailEnabled: true,
    marketingOptIn: { granted: false, changedAt: null, textVersion: "" },
  });
  await db.doc(`households/${hid}/members/${uid}`).set({ uid, role: "member", displayName: "Member", joinedAt: Timestamp.now() });
  return uid;
}

/** Items of a household as stored on the server, by id. */
export async function serverItems(hid: string): Promise<Record<string, Record<string, unknown>>> {
  const snap = await admin().db.collection(`households/${hid}/items`).get();
  return Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
}

/** Soft-deletes a location the way the `deleteLocation` function does (as another client). */
export async function adminDeleteLocation(hid: string, id: string): Promise<void> {
  await admin().db.doc(`households/${hid}/locations/${id}`).update({ deletedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
}

/** Writes one item with chosen fields as "another client" (server `updatedAt`) and returns its id. */
export async function adminCreateItem(hid: string, locationId: string, name: string, extra: Record<string, unknown> = {}): Promise<string> {
  const ref = admin().db.collection(`households/${hid}/items`).doc();
  await ref.set({
    name, description: "", quantity: 1, condition: "good", locationId, category: "tools", brand: "", model: "", tags: [],
    purchaseDate: null, warrantyExpiresOn: null, photo: null, documents: [], createdBy: "seed", updatedBy: "seed",
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), deletedAt: null, ...extra,
  });
  return ref.id;
}

/** Storage reference of a file as the app stores it on the item (`FileRef`). */
export const fileRef = (hid: string, itemId: string, id: string, originalName: string, contentType: string, size = 1000) =>
  ({ path: `households/${hid}/items/${itemId}/${id}`, contentType, size, originalName });

/** Writes a file to Cloud Storage with the Admin SDK (as if uploaded earlier by someone else). */
export async function putStoredFile(path: string, data: Buffer, contentType: string): Promise<void> {
  await admin().bucket.file(path).save(data, { contentType });
}

/** Files stored for an item, as the server holds them. */
export async function storedFiles(hid: string, itemId: string): Promise<{ id: string; contentType: string; bytes: Buffer }[]> {
  const [files] = await admin().bucket.getFiles({ prefix: `households/${hid}/items/${itemId}/` });
  const read = await Promise.all(files.map(async (f) => {
    try {
      return { id: f.name.split("/").pop()!, contentType: String(f.metadata.contentType), bytes: (await f.download())[0] };
    } catch (e) {
      if ((e as { code?: number }).code === 404) return null; // deleted between listing and download: it is gone, as the caller waits for
      throw e;
    }
  }));
  return read.filter((f) => f !== null);
}

/** The item document as stored on the server. */
export async function serverItem(hid: string, itemId: string): Promise<Record<string, any>> {
  return (await admin().db.doc(`households/${hid}/items/${itemId}`).get()).data() ?? {};
}

/** Signs in through the Auth emulator and returns an ID token (what the app would send to Storage). */
export async function idTokenOf(email: string, password: string): Promise<string> {
  const res = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  return ((await res.json()) as { idToken: string }).idToken;
}

/** HTTP status of reading a stored file through the Storage emulator, with or without a user token. */
export async function readStoredFileStatus(path: string, idToken: string | null): Promise<number> {
  const url = `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}/v0/b/${PROJECT}.appspot.com/o/${encodeURIComponent(path)}?alt=media`;
  return (await fetch(url, { headers: idToken ? { Authorization: `Firebase ${idToken}` } : {} })).status;
}

/** Runs the alert job the way the hourly schedule would, as if it were `at`. Other tests' households take part too. */
export async function runAlertJob(at: Date): Promise<void> {
  const res = await fetch(`http://127.0.0.1:5001/${PROJECT}/us-east1/devRunAlerts?at=${encodeURIComponent(at.toISOString())}`);
  if (!res.ok) throw new Error(`alert job: ${res.status} ${await res.text()}`);
}

/** Push addresses registered for an account. */
export async function deviceTokens(email: string): Promise<string[]> {
  return (await admin().db.collection(`users/${await uidOf(email)}/devices`).get()).docs.map((d) => d.get("fcmToken") as string);
}
export const deviceCount = async (email: string): Promise<number> => (await deviceTokens(email)).length;

/** Emails to an address and pushes to its devices (or the given tokens), as the local senders stored them. */
export async function messagesTo(email: string, tokens?: string[]): Promise<{ channel: string; subject?: string; text?: string; title?: string; body?: string; url?: string }[]> {
  const to = [email, ...(tokens ?? await deviceTokens(email))];
  return (await admin().db.collection("devMessages").where("to", "in", to).get()).docs.map((d) => d.data() as { channel: string });
}

/** The profile document as stored on the server. */
export async function serverProfile(email: string): Promise<Record<string, any>> {
  return (await admin().db.doc(`users/${await uidOf(email)}`).get()).data() ?? {};
}

/** Creates a verified administrator. The claim is there before the first sign-in, so its token holds it. */
export async function createAdmin(email: string, password: string): Promise<void> {
  await invite(email);
  const uid = await createAuthUser(email, password);
  await admin().auth.setCustomUserClaims(uid, { admin: true });
  await admin().db.doc(`admins/${uid}`).set({ addedAt: Timestamp.now() });
}

/** Whether a document exists, by path. */
export const docExists = async (path: string): Promise<boolean> => (await admin().db.doc(path).get()).exists;

/** Turns savings mode on or off for everyone. Only for a test that runs alone. */
export async function setSavings(savings: boolean): Promise<void> { await admin().db.doc("config/app").set({ savings }); }

/** HTTP status of the `admin` callable for a token. */
export async function adminCallStatus(idToken: string): Promise<number> {
  return (await fetch(`http://127.0.0.1:5001/${PROJECT}/us-east1/admin`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` }, body: JSON.stringify({ data: { action: "overview" } }),
  })).status;
}
