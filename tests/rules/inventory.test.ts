import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";

let env: RulesTestEnvironment;
const now = Timestamp.now();

const item = (uid: string, extra: Record<string, unknown> = {}) => ({
  name: "Drill", description: "", quantity: 1, condition: "good", locationId: "loc1", category: "tools",
  brand: "", model: "", tags: [], purchaseDate: null, warrantyExpiresOn: null, photo: null, documents: [],
  createdBy: uid, updatedBy: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), deletedAt: null, ...extra,
});
const location = (extra: Record<string, unknown> = {}) => ({
  name: "Garage", kind: "room", parentId: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), deletedAt: null, ...extra,
});
const stored = (uid: string, extra: Record<string, unknown> = {}) => ({ ...item(uid), createdAt: now, updatedAt: now, ...extra });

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
    await setDoc(doc(db, "households/h1"), { name: "Home", ownerUid: "alice", timeZone: "UTC", createdAt: now, country: null, plan: "free" });
    await setDoc(doc(db, "households/h1/members/alice"), { uid: "alice", role: "owner", displayName: "Alice", joinedAt: now });
    await setDoc(doc(db, "households/h1/members/bob"), { uid: "bob", role: "member", displayName: "Bob", joinedAt: now });
    await setDoc(doc(db, "households/h1/items/i1"), stored("alice"));
    await setDoc(doc(db, "households/h1/items/trashed"), stored("alice", { deletedAt: now }));
    await setDoc(doc(db, "households/h1/locations/l1"), { name: "Garage", kind: "room", parentId: null, createdAt: now, updatedAt: now, deletedAt: null });
    await setDoc(doc(db, "households/h1/locations/gone"), { name: "Old", kind: "room", parentId: null, createdAt: now, updatedAt: now, deletedAt: now });
  });
});
const as = (uid: string) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const touch = (uid: string, extra: Record<string, unknown> = {}) => ({ updatedAt: serverTimestamp(), updatedBy: uid, ...extra });

describe("members", () => {
  test.each(["alice", "bob"])("%s creates, lists, edits, trashes and restores an item", async (uid) => {
    const db = as(uid);
    await assertSucceeds(setDoc(doc(db, "households/h1/items/new1"), item(uid)));
    await assertSucceeds(getDocs(collection(db, "households/h1/items")));
    await assertSucceeds(updateDoc(doc(db, "households/h1/items/i1"), touch(uid, { quantity: 3, tags: ["a", "b"], brand: "Bosch" })));
    await assertSucceeds(updateDoc(doc(db, "households/h1/items/i1"), touch(uid, { deletedAt: serverTimestamp() })));
    await assertSucceeds(updateDoc(doc(db, "households/h1/items/trashed"), touch(uid, { deletedAt: null })));
  });
  test.each(["alice", "bob"])("%s creates, renames and moves a location", async (uid) => {
    const db = as(uid);
    await assertSucceeds(setDoc(doc(db, "households/h1/locations/n1"), location({ parentId: "l1" })));
    await assertSucceeds(getDocs(collection(db, "households/h1/locations")));
    await assertSucceeds(updateDoc(doc(db, "households/h1/locations/n1"), { name: "Shelf", updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db, "households/h1/locations/n1"), { parentId: null, updatedAt: serverTimestamp() }));
  });
  test("an item whose locationId does not exist is accepted (offline edits must not be discarded)", () =>
    assertSucceeds(setDoc(doc(as("bob"), "households/h1/items/orphan"), item("bob", { locationId: "nowhere" }))));
  test("a valid item with dates, 10 tags and a long name", () =>
    assertSucceeds(setDoc(doc(as("bob"), "households/h1/items/full"), item("bob", {
      name: "x".repeat(120), description: "d".repeat(2000), quantity: 9999, purchaseDate: "2026-01-02", warrantyExpiresOn: "2028-01-02",
      tags: Array.from({ length: 10 }, (_, i) => `tag${i}`),
    }))));
});

describe("strangers", () => {
  test.each([["eve", () => as("eve")], ["anon", () => anon()]])("%s cannot read or write", async (_n, get) => {
    const db = get();
    await assertFails(getDoc(doc(db, "households/h1/items/i1")));
    await assertFails(getDocs(collection(db, "households/h1/items")));
    await assertFails(getDocs(collection(db, "households/h1/locations")));
    await assertFails(setDoc(doc(db, "households/h1/items/x"), item("eve")));
    await assertFails(setDoc(doc(db, "households/h1/locations/x"), location()));
    await assertFails(updateDoc(doc(db, "households/h1/items/i1"), touch("eve", { quantity: 2 })));
  });
});

describe("rejected writes", () => {
  const create = (data: Record<string, unknown>) => setDoc(doc(as("alice"), "households/h1/items/new1"), data);
  test("hard delete", async () => {
    await assertFails(deleteDoc(doc(as("alice"), "households/h1/items/i1")));
    await assertFails(deleteDoc(doc(as("alice"), "households/h1/locations/l1")));
  });
  test("client sets location.deletedAt", () =>
    assertFails(updateDoc(doc(as("alice"), "households/h1/locations/l1"), { deletedAt: serverTimestamp(), updatedAt: serverTimestamp() })));
  test("creating a location that is already deleted", () =>
    assertFails(setDoc(doc(as("alice"), "households/h1/locations/n"), location({ deletedAt: serverTimestamp() }))));
  test("editing a deleted location", () =>
    assertFails(updateDoc(doc(as("alice"), "households/h1/locations/gone"), { name: "Back", updatedAt: serverTimestamp() })));
  test("location as its own parent", async () => {
    await assertFails(setDoc(doc(as("alice"), "households/h1/locations/n"), location({ parentId: "n" })));
    await assertFails(updateDoc(doc(as("alice"), "households/h1/locations/l1"), { parentId: "l1", updatedAt: serverTimestamp() }));
  });
  test("client-chosen updatedAt or createdAt", async () => {
    await assertFails(create(item("alice", { updatedAt: Timestamp.now() })));
    await assertFails(create(item("alice", { createdAt: Timestamp.now() })));
    await assertFails(updateDoc(doc(as("alice"), "households/h1/items/i1"), touch("alice", { updatedAt: Timestamp.now() })));
    await assertFails(updateDoc(doc(as("alice"), "households/h1/items/i1"), touch("alice", { createdAt: serverTimestamp() })));
    await assertFails(updateDoc(doc(as("alice"), "households/h1/locations/l1"), { name: "X", updatedAt: Timestamp.now() }));
  });
  test("an update without updatedAt", () => assertFails(updateDoc(doc(as("alice"), "households/h1/items/i1"), { quantity: 2, updatedBy: "alice" })));
  test("changed createdBy, or another user's uid in createdBy/updatedBy", async () => {
    await assertFails(updateDoc(doc(as("alice"), "households/h1/items/i1"), touch("alice", { createdBy: "bob" })));
    await assertFails(updateDoc(doc(as("alice"), "households/h1/items/i1"), touch("alice", { updatedBy: "bob" })));
    await assertFails(create(item("alice", { createdBy: "bob" })));
    await assertFails(create(item("alice", { updatedBy: "bob" })));
  });
  test("an extra or missing field", async () => {
    await assertFails(create(item("alice", { extra: 1 })));
    const { brand: _b, ...missing } = item("alice");
    await assertFails(create(missing));
    await assertFails(updateDoc(doc(as("alice"), "households/h1/items/i1"), touch("alice", { extra: 1 })));
    await assertFails(setDoc(doc(as("alice"), "households/h1/locations/n"), location({ extra: 1 })));
  });
  test.each([
    ["category", { category: "toys" }], ["condition", { condition: "mint" }], ["quantity 0", { quantity: 0 }],
    ["quantity 1.5", { quantity: 1.5 }], ["quantity string", { quantity: "3" }], ["quantity 10000", { quantity: 10000 }],
    ["name list", { name: ["a"] }], ["name 121", { name: "x".repeat(121) }], ["name blank", { name: "  " }],
    ["description 2001", { description: "x".repeat(2001) }], ["brand 81", { brand: "x".repeat(81) }],
    ["numeric tag", { tags: [5] }], ["11 tags", { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }],
    ["tag 31", { tags: ["x".repeat(31)] }], ["tags not a list", { tags: "a" }],
    ["photo", { photo: { path: "p", contentType: "image/png", size: 1, originalName: "a" } }], ["documents", { documents: [{}] }],
    ["malformed date", { purchaseDate: "2026-13-01" }], ["date as text", { warrantyExpiresOn: "tomorrow" }],
    ["empty locationId", { locationId: "" }], ["long locationId", { locationId: "x".repeat(129) }], ["numeric locationId", { locationId: 5 }],
    ["deletedAt client time", { deletedAt: Timestamp.now() }],
  ])("item with bad %s", (_n, extra) => assertFails(create(item("alice", extra))));
  test.each([
    ["kind", { kind: "garage" }], ["name 81", { name: "x".repeat(81) }], ["name blank", { name: " " }],
    ["parent empty", { parentId: "" }], ["parent number", { parentId: 3 }],
  ])("location with bad %s", (_n, extra) => assertFails(setDoc(doc(as("alice"), "households/h1/locations/n"), location(extra))));
  test("an item cannot be edited into a bad shape", async () => {
    await assertFails(updateDoc(doc(as("alice"), "households/h1/items/i1"), touch("alice", { quantity: 0 })));
    await assertFails(updateDoc(doc(as("alice"), "households/h1/items/i1"), touch("alice", { photo: { path: "p" } })));
  });
});
