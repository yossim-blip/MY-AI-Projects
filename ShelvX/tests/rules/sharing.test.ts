import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, test } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, Timestamp, updateDoc, where } from "firebase/firestore";

let env: RulesTestEnvironment;
beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-shelvx",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
afterAll(() => env.cleanup());
const admin = (fn: (db: ReturnType<typeof as>) => Promise<unknown>) => env.withSecurityRulesDisabled(async (c) => { await fn(c.firestore() as never); });
const as = (uid: string) => env.authenticatedContext(uid).firestore();

beforeEach(async () => {
  await env.clearFirestore();
  await admin(async (db) => {
    await setDoc(doc(db, "households/h1"), { name: "Home", ownerUid: "alice", timeZone: "UTC", createdAt: Timestamp.now(), country: null, plan: "free" });
    for (const uid of ["alice", "bob"]) await setDoc(doc(db, `households/h1/members/${uid}`), { uid, role: uid === "alice" ? "owner" : "member", displayName: uid, joinedAt: Timestamp.now() });
    await setDoc(doc(db, "households/h1/items/i1"), { name: "Drill", deletedAt: null });
    await setDoc(doc(db, "invites/abc"), { householdId: "h1", createdBy: "alice", createdAt: Timestamp.now(), expiresAt: Timestamp.now(), usedAt: null });
  });
});

test("invitations are closed to every client, the owner included", async () => {
  for (const db of [as("alice"), as("bob"), env.unauthenticatedContext().firestore()]) {
    await assertFails(getDoc(doc(db, "invites/abc")));
    await assertFails(getDocs(query(collection(db, "invites"), where("householdId", "==", "h1"))));
    await assertFails(setDoc(doc(db, "invites/new"), { householdId: "h1" }));
    await assertFails(updateDoc(doc(db, "invites/abc"), { usedAt: null }));
    await assertFails(deleteDoc(doc(db, "invites/abc")));
  }
});
test("a removed member loses the household, its members and its inventory", async () => {
  const paths = ["households/h1", "households/h1/members/alice", "households/h1/items/i1"];
  for (const p of paths) await assertSucceeds(getDoc(doc(as("bob"), p)));
  await admin((db) => deleteDoc(doc(db, "households/h1/members/bob")));
  for (const p of paths) await assertFails(getDoc(doc(as("bob"), p)));
  await assertFails(getDocs(collection(as("bob"), "households/h1/items")));
});
test("after a transfer the new owner renames the household and the former one cannot", async () => {
  await admin((db) => updateDoc(doc(db, "households/h1"), { ownerUid: "bob" }));
  await assertSucceeds(updateDoc(doc(as("bob"), "households/h1"), { name: "Bob's" }));
  await assertFails(updateDoc(doc(as("alice"), "households/h1"), { name: "Alice's" }));
});
test("members, the owner included, cannot add, promote or remove anyone directly", async () => {
  for (const uid of ["alice", "bob"]) {
    await assertFails(setDoc(doc(as(uid), "households/h1/members/eve"), { uid: "eve", role: "member", displayName: "Eve", joinedAt: Timestamp.now() }));
    await assertFails(updateDoc(doc(as(uid), "households/h1/members/bob"), { role: "owner" }));
    await assertFails(deleteDoc(doc(as(uid), "households/h1/members/bob")));
  }
});
