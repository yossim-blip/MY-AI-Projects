import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, deleteField, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";
import { getBytes, ref, uploadBytes } from "firebase/storage";

let env: RulesTestEnvironment;
beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-shelvx",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
    storage: { rules: readFileSync("storage.rules", "utf8"), host: "127.0.0.1", port: 9199 },
  });
});
afterAll(() => env.cleanup());
const setup = (f: (db: ReturnType<ReturnType<RulesTestEnvironment["authenticatedContext"]>["firestore"]>) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (c) => { await f(c.firestore()); });
beforeEach(async () => {
  await env.clearFirestore();
  await setup(async (db) => {
    await setDoc(doc(db, "users/alice"), {
      displayName: "A", locale: "en", activeHouseholdId: "h1", pushEnabled: false, emailEnabled: true,
      marketingOptIn: { granted: false, changedAt: null, textVersion: "" }, deletionRequestedAt: Timestamp.now(),
    });
    await setDoc(doc(db, "households/h1"), { name: "Home", ownerUid: "alice", timeZone: "UTC", createdAt: Timestamp.now(), country: null, plan: "free", deletionRequestedAt: Timestamp.now() });
    await setDoc(doc(db, "households/h1/members/alice"), { uid: "alice", role: "owner", displayName: "A", joinedAt: Timestamp.now() });
    for (const p of ["parked/alice", "deletionRequests/account_alice", "errorReports/r1", "adminAudit/a1", "admins/root", "system/storage"]) await setDoc(doc(db, p), { uid: "alice" });
  });
});
const as = (uid: string, claims = {}) => env.authenticatedContext(uid, claims);
let seq = 0;
const upload = (uid: string) => uploadBytes(ref(as(uid).storage(), `households/h1/items/i1/admin${++seq}`), new Uint8Array(10).fill(1), { contentType: "image/jpeg" });

test("administration records are closed to clients, administrators included: they go through the server", async () => {
  for (const db of [as("alice").firestore(), as("root", { admin: true }).firestore()]) {
    for (const p of ["parked/alice", "deletionRequests/account_alice", "errorReports/r1", "adminAudit/a1", "admins/root", "system/storage"]) {
      await assertFails(getDoc(doc(db, p)));
      await assertFails(setDoc(doc(db, p), { uid: "alice" }));
      await assertFails(deleteDoc(doc(db, p)));
    }
  }
  await assertFails(getDoc(doc(as("root", { admin: true }).firestore(), "households/h1")));
});
test("a person cannot clear their own waiting deletion", async () => {
  const db = as("alice").firestore();
  await assertFails(updateDoc(doc(db, "users/alice"), { deletionRequestedAt: deleteField() }));
  await assertFails(updateDoc(doc(db, "households/h1"), { deletionRequestedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(db, "households/h1"), { name: "New" }));
});
test("an owner whose access is closed cannot change the household", async () => {
  await setup((db) => deleteDoc(doc(db, "households/h1/members/alice")));
  await assertFails(updateDoc(doc(as("alice").firestore(), "households/h1"), { name: "New" }));
  await assertFails(upload("alice"));
});
describe("savings mode", () => {
  test("blocks uploads and nothing else", async () => {
    await assertSucceeds(upload("alice")); // no configuration yet
    const path = `households/h1/items/i1/admin${seq}`;
    await setup((db) => setDoc(doc(db, "config/app"), { savings: true }));
    await assertFails(upload("alice"));
    await assertSucceeds(getBytes(ref(as("alice").storage(), path)));
    await setup((db) => setDoc(doc(db, "config/app"), { savings: false }));
    await assertSucceeds(upload("alice"));
  });
  test("people can read that it is on, and cannot change it", async () => {
    await assertSucceeds(getDoc(doc(as("alice").firestore(), "config/app")));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "config/app")));
    await assertFails(setDoc(doc(as("alice").firestore(), "config/app"), { savings: false }));
  });
});
