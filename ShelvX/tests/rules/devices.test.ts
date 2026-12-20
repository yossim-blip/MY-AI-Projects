import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, test } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp } from "firebase/firestore";

let env: RulesTestEnvironment;
beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-shelvx", firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 } });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, "users/alice/devices/d1"), { fcmToken: "tok", lastSeenAt: Timestamp.now() });
    await setDoc(doc(db, "households/h1/members/alice"), { uid: "alice", role: "owner", displayName: "A", joinedAt: Timestamp.now() });
    for (const p of ["households/h1/reminders/r1", "outbox/m1", "system/alerts", "devMessages/x"]) await setDoc(doc(db, p), { uid: "alice" });
  });
});
const as = (uid: string) => env.authenticatedContext(uid).firestore();
const device = (over = {}) => ({ fcmToken: "tok", lastSeenAt: serverTimestamp(), ...over });

test("a person manages their own devices", async () => {
  await assertSucceeds(getDocs(collection(as("alice"), "users/alice/devices")));
  await assertSucceeds(setDoc(doc(as("alice"), "users/alice/devices/d2"), device()));
  await assertSucceeds(setDoc(doc(as("alice"), "users/alice/devices/d2"), device({ fcmToken: "x".repeat(4096) })));
  await assertSucceeds(deleteDoc(doc(as("alice"), "users/alice/devices/d2")));
});
test("nobody else reads, adds or deletes them", async () => {
  for (const db of [as("bob"), env.unauthenticatedContext().firestore()]) {
    await assertFails(getDoc(doc(db, "users/alice/devices/d1")));
    await assertFails(setDoc(doc(db, "users/alice/devices/d2"), device()));
    await assertFails(deleteDoc(doc(db, "users/alice/devices/d1")));
  }
});
test("a device needs a token of 1 to 4096 characters, server time and nothing else", async () => {
  for (const bad of [{ fcmToken: "" }, { fcmToken: "x".repeat(4097) }, { fcmToken: 5 }, { lastSeenAt: Timestamp.fromMillis(1) }, { extra: 1 }]) {
    await assertFails(setDoc(doc(as("alice"), "users/alice/devices/d2"), device(bad)));
  }
});
test("reminders, the outbox, job records and local test messages are closed to clients", async () => {
  for (const p of ["households/h1/reminders/r1", "outbox/m1", "system/alerts", "devMessages/x"]) {
    await assertFails(getDoc(doc(as("alice"), p)));
    await assertFails(setDoc(doc(as("alice"), p), { uid: "alice" }));
    await assertFails(deleteDoc(doc(as("alice"), p)));
  }
});
