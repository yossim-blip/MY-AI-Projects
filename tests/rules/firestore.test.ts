import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc,
  Timestamp, updateDoc, where,
} from "firebase/firestore";

let env: RulesTestEnvironment;

const profile = (extra: Record<string, unknown> = {}) => ({
  displayName: "User", locale: "he", activeHouseholdId: "h1", pushEnabled: false, emailEnabled: true,
  marketingOptIn: { granted: false, changedAt: null, textVersion: "" }, ...extra,
});
const household = (ownerUid: string) => ({
  name: "My home", ownerUid, timeZone: "UTC", createdAt: Timestamp.now(), country: null, plan: "free",
});

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-shelvx",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/alice"), profile({ displayName: "Alice" }));
    await setDoc(doc(db, "users/bob"), profile({ displayName: "Bob" }));
    await setDoc(doc(db, "users/eve"), profile({ displayName: "Eve", activeHouseholdId: "eve-home" }));
    await setDoc(doc(db, "households/h1"), household("alice"));
    await setDoc(doc(db, "households/h3"), household("alice"));
    for (const h of ["h1", "h3"]) {
      await setDoc(doc(db, `households/${h}/members/alice`), { uid: "alice", role: "owner", displayName: "Alice", joinedAt: Timestamp.now() });
    }
    await setDoc(doc(db, "households/h1/members/bob"), { uid: "bob", role: "member", displayName: "Bob", joinedAt: Timestamp.now() });
    await setDoc(doc(db, "allowlist/x"), { email: "a@b.c", addedBy: "t", addedAt: Timestamp.now() });
  });
});

const as = (uid: string) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();

describe("allowed", () => {
  test("Alice reads her profile", () => assertSucceeds(getDoc(doc(as("alice"), "users/alice"))));
  test("Alice and Bob read h1", async () => {
    await assertSucceeds(getDoc(doc(as("alice"), "households/h1")));
    await assertSucceeds(getDoc(doc(as("bob"), "households/h1")));
  });
  test("Alice and Bob list h1 members", async () => {
    await assertSucceeds(getDocs(collection(as("alice"), "households/h1/members")));
    await assertSucceeds(getDocs(collection(as("bob"), "households/h1/members")));
  });
  test("Alice updates locale", () => assertSucceeds(updateDoc(doc(as("alice"), "users/alice"), { locale: "en" })));
  test("Alice switches to another household she belongs to", () =>
    assertSucceeds(updateDoc(doc(as("alice"), "users/alice"), { activeHouseholdId: "h3" })));
  test("Alice renames h1", () => assertSucceeds(updateDoc(doc(as("alice"), "households/h1"), { name: "Dana's home" })));
  test("Bob queries his own memberships", () =>
    assertSucceeds(getDocs(query(collectionGroup(as("bob"), "members"), where("uid", "==", "bob")))));
  test("Alice sets marketingOptIn with a server timestamp", () =>
    assertSucceeds(updateDoc(doc(as("alice"), "users/alice"), {
      marketingOptIn: { granted: true, changedAt: serverTimestamp(), textVersion: "2026-12-v1" },
    })));
});

describe("denied", () => {
  test("strangers and signed-out users read nothing", async () => {
    for (const db of [as("eve"), anon()]) {
      await assertFails(getDoc(doc(db, "users/alice")));
      await assertFails(getDoc(doc(db, "households/h1")));
      await assertFails(getDocs(collection(db, "households/h1/members")));
    }
  });
  test("listing users, and an unfiltered members group query", async () => {
    await assertFails(getDocs(collection(as("alice"), "users")));
    await assertFails(getDocs(collectionGroup(as("eve"), "members")));
  });
  test("members cannot rename or change plan/owner", async () => {
    await assertFails(updateDoc(doc(as("bob"), "households/h1"), { name: "Mine" }));
    await assertFails(updateDoc(doc(as("alice"), "households/h1"), { plan: "pro" }));
    await assertFails(updateDoc(doc(as("alice"), "households/h1"), { ownerUid: "bob" }));
  });
  test("membership documents are not client-writable", async () => {
    await assertFails(updateDoc(doc(as("bob"), "households/h1/members/bob"), { role: "owner" }));
    await assertFails(setDoc(doc(as("eve"), "households/h1/members/eve"), { uid: "eve", role: "member", displayName: "Eve", joinedAt: Timestamp.now() }));
  });
  test("no client creates or deletes", async () => {
    await assertFails(setDoc(doc(as("mallory"), "users/mallory"), profile()));
    await assertFails(setDoc(doc(as("eve"), "households/h2"), household("eve")));
    await assertFails(deleteDoc(doc(as("alice"), "users/alice")));
  });
  test("invalid profile values", async () => {
    await assertFails(updateDoc(doc(as("eve"), "users/eve"), { activeHouseholdId: "h1" }));
    await assertFails(updateDoc(doc(as("alice"), "users/alice"), { displayName: "" }));
    await assertFails(updateDoc(doc(as("alice"), "users/alice"), { displayName: "   " }));
    await assertFails(updateDoc(doc(as("alice"), "households/h1"), { name: "   " }));
    await assertFails(updateDoc(doc(as("alice"), "users/alice"), { locale: "english" }));
    await assertFails(updateDoc(doc(as("alice"), "users/alice"), { pushEnabled: "yes" }));
  });
  test("marketingOptIn must use server time", async () => {
    await assertFails(updateDoc(doc(as("alice"), "users/alice"), {
      marketingOptIn: { granted: true, changedAt: Timestamp.fromMillis(1000), textVersion: "v1" },
    }));
  });
  test("allowlist is closed", async () => {
    await assertFails(getDoc(doc(as("alice"), "allowlist/x")));
    await assertFails(setDoc(doc(as("alice"), "allowlist/y"), { email: "a@b.c" }));
  });
});

describe("household settings validation", () => {
  const rename = (data: Record<string, unknown>) => updateDoc(doc(as("alice"), "households/h1"), data);
  test("valid time zone and country are accepted", async () => {
    await assertSucceeds(rename({ timeZone: "Asia/Jerusalem" }));
    await assertSucceeds(rename({ timeZone: "UTC", country: "IL" }));
    await assertSucceeds(rename({ country: null }));
  });
  test("invalid time zone or country is refused", async () => {
    await assertFails(rename({ timeZone: "" }));
    await assertFails(rename({ timeZone: "Mars Base!" }));
    await assertFails(rename({ timeZone: "A".repeat(1000) }));
    await assertFails(rename({ timeZone: 5 }));
    await assertFails(rename({ country: "Israel" }));
    await assertFails(rename({ country: "il" }));
  });
});
