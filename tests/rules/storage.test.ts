import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, doc, setDoc, Timestamp } from "firebase/firestore";
import { deleteObject, getBytes, getMetadata, listAll, ref, updateMetadata, uploadBytes } from "firebase/storage";

const MAX = 10_485_760;
const FILE = "households/h1/items/i1/f1";
const now = Timestamp.now();
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-shelvx",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
    storage: { rules: readFileSync("storage.rules", "utf8"), host: "127.0.0.1", port: 9199 },
  });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [h, uid, role] of [["h1", "alice", "owner"], ["h1", "bob", "member"], ["h2", "eve", "owner"]] as const) {
      await setDoc(doc(db, `households/${h}/members/${uid}`), { uid, role, displayName: uid, joinedAt: now });
    }
    await setDoc(doc(db, "households/h1/items/i1"), { name: "Drill", deletedAt: null });
    await setDoc(doc(db, "households/h1/items/trashed"), { name: "Old", deletedAt: now });
    await uploadBytes(ref(ctx.storage(), FILE), bytes(100), { contentType: "image/jpeg" });
    await uploadBytes(ref(ctx.storage(), "households/h1/items/trashed/f1"), bytes(100), { contentType: "image/jpeg" });
  });
});

// `clearStorage` does not remove files between tests in this emulator, so every test uploads to a path of its own.
let seq = 0;
const fresh = () => `households/h1/items/i1/n${++seq}`;
const bytes = (n: number) => new Uint8Array(n).fill(1);
const as = (uid: string) => env.authenticatedContext(uid).storage();
const anon = () => env.unauthenticatedContext().storage();
const put = (s: ReturnType<typeof as>, path: string, n = 100, contentType = "image/jpeg") => uploadBytes(ref(s, path), bytes(n), { contentType });

describe("members", () => {
  test.each(["alice", "bob"])("%s uploads, reads and deletes a file of a live item", async (uid) => {
    const s = as(uid);
    const path = fresh();
    await assertSucceeds(put(s, path));
    expect((await assertSucceeds(getBytes(ref(s, path)))).byteLength).toBe(100);
    await assertSucceeds(deleteObject(ref(s, path)));
    await expect(getBytes(ref(s, path))).rejects.toMatchObject({ code: "storage/object-not-found" }); // allowed to ask, but gone
  });
  test("a file of a trashed item can be read, but nothing can be added to it", async () => {
    await assertSucceeds(getBytes(ref(as("bob"), "households/h1/items/trashed/f1")));
    await assertFails(put(as("bob"), "households/h1/items/trashed/f2"));
  });
  test("upload to a missing item is refused", () => assertFails(put(as("alice"), "households/h1/items/nope/f1")));
  test("an existing file cannot be overwritten and its metadata cannot be changed", async () => {
    await assertFails(put(as("alice"), FILE));
    await assertFails(updateMetadata(ref(as("alice"), FILE), { contentType: "text/html" }));
  });
  test("listing a folder is refused", () => assertFails(listAll(ref(as("alice"), "households/h1/items/i1"))));
  test.each(["x.jpg", "households/h1/f1", "households/h1/items/i1/a/b", "households/h1/locations/i1/f1", "users/alice/f1"])("path %s is refused", (p) =>
    assertFails(put(as("alice"), p)));
});

describe("content", () => {
  test.each(["image/jpeg", "image/png", "image/webp", "application/pdf"])("%s is accepted", (t) =>
    assertSucceeds(put(as("alice"), fresh(), 100, t)));
  test.each(["text/html", "image/svg+xml", "image/heic", "application/octet-stream"])("%s is refused", (t) =>
    assertFails(put(as("alice"), fresh(), 100, t)));
  test("exactly 10 MB is accepted", () => assertSucceeds(put(as("alice"), fresh(), MAX)));
  test("one byte more is refused", () => assertFails(put(as("alice"), fresh(), MAX + 1)));
  test("an empty file is refused", () => assertFails(put(as("alice"), fresh(), 0)));
});

describe("everyone else", () => {
  test.each([["another household", () => as("eve")], ["signed out", () => anon()]] as const)("%s cannot read, upload or delete", async (_n, who) => {
    await assertFails(getBytes(ref(who(), FILE)));
    await assertFails(getMetadata(ref(who(), FILE)));
    await assertFails(put(who(), fresh()));
    await assertFails(deleteObject(ref(who(), FILE)));
  });
  test("a removed member loses access to a file they could read before", async () => {
    await assertSucceeds(getBytes(ref(as("bob"), FILE)));
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), "households/h1/members/bob")));
    await assertFails(getBytes(ref(as("bob"), FILE)));
  });
});

// Membership lookups from Storage rules were reported as unreliable on Windows: mix many at once.
test("20 parallel reads by a member all succeed while 20 by a stranger all fail", async () => {
  const [bob, eve] = [as("bob"), as("eve")];
  await Promise.all(Array.from({ length: 20 }, () => [assertSucceeds(getBytes(ref(bob, FILE))), assertFails(getBytes(ref(eve, FILE)))]).flat());
});
