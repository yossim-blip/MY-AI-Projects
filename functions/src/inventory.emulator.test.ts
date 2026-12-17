import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";
import { handleDeleteLocationCall, removeLocation } from "./deleteLocation";
import { getStorage } from "firebase-admin/storage";
import { purgeDeleted, type PurgeBucket } from "./purge";

let db: Firestore;
const none: PurgeBucket = { deleteFiles: async () => {} }; // for tests about documents only
const DAY = 86_400_000;
const NOW = new Date("2026-12-17T12:00:00Z");
const ago = (days: number) => Timestamp.fromMillis(NOW.getTime() - days * DAY);

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("run through `npm run test:functions`");
  if (getApps().length === 0) initializeApp({ projectId: "demo-shelvx", storageBucket: "demo-shelvx.appspot.com" });
  db = getFirestore();
});
beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-shelvx/databases/(default)/documents`, { method: "DELETE" });
  await db.doc("households/h1/members/alice").set({ uid: "alice", role: "owner", displayName: "A", joinedAt: Timestamp.now() });
  await db.doc("households/h1/locations/l1").set({ name: "Garage", kind: "room", parentId: null, createdAt: Timestamp.now(), updatedAt: ago(5), deletedAt: null });
});
const item = (locationId: string, deletedAt: Timestamp | null = null) =>
  ({ name: "x", locationId, createdAt: Timestamp.now(), updatedAt: Timestamp.now(), deletedAt });
const call = (uid: string | null, data: unknown) =>
  handleDeleteLocationCall(db, { auth: uid ? { uid, token: {} } : undefined, data });
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e: { code: string }) => e.code);

describe("removeLocation", () => {
  test("an empty location is deleted but the document stays; repeating is still deleted", async () => {
    expect(await removeLocation(db, "alice", "h1", "l1")).toBe("deleted");
    const d = (await db.doc("households/h1/locations/l1").get()).data()!;
    expect(d.deletedAt).toBeInstanceOf(Timestamp);
    expect(d.updatedAt.toMillis()).toBeGreaterThan(ago(1).toMillis());
    const first = d.deletedAt.toMillis();
    expect(await removeLocation(db, "alice", "h1", "l1")).toBe("deleted");
    expect((await db.doc("households/h1/locations/l1").get()).data()!.deletedAt.toMillis()).toBe(first);
  });
  test("a live item blocks deletion", async () => {
    await db.doc("households/h1/items/i1").set(item("l1"));
    expect(await removeLocation(db, "alice", "h1", "l1")).toBe("not_empty");
    expect((await db.doc("households/h1/locations/l1").get()).data()!.deletedAt).toBeNull();
  });
  test("a live child blocks deletion", async () => {
    await db.doc("households/h1/locations/l2").set({ name: "Shelf", kind: "shelf", parentId: "l1", createdAt: Timestamp.now(), updatedAt: Timestamp.now(), deletedAt: null });
    expect(await removeLocation(db, "alice", "h1", "l1")).toBe("not_empty");
  });
  test("only trashed items and deleted children do not block", async () => {
    await db.doc("households/h1/items/i1").set(item("l1", ago(1)));
    await db.doc("households/h1/locations/l2").set({ name: "Old", kind: "shelf", parentId: "l1", createdAt: Timestamp.now(), updatedAt: Timestamp.now(), deletedAt: ago(1) });
    expect(await removeLocation(db, "alice", "h1", "l1")).toBe("deleted");
  });
  test("an unknown location is reported as deleted", async () => {
    expect(await removeLocation(db, "alice", "h1", "nope")).toBe("deleted");
    expect((await db.doc("households/h1/locations/nope").get()).exists).toBe(false);
  });
  test("a non-member is refused and nothing changes", async () => {
    expect(await code(removeLocation(db, "eve", "h1", "l1"))).toBe("permission-denied");
    expect((await db.doc("households/h1/locations/l1").get()).data()!.deletedAt).toBeNull();
  });
});

describe("deleteLocation call", () => {
  test("a member deletes", async () => expect(await call("alice", { householdId: "h1", locationId: "l1" })).toEqual({ status: "deleted" }));
  test("signed out is unauthenticated", async () => expect(await code(call(null, { householdId: "h1", locationId: "l1" }))).toBe("unauthenticated"));
  test.each([[{}], [{ householdId: "", locationId: "l1" }], [{ householdId: "h1", locationId: "a/b" }],
    [{ householdId: "h/1", locationId: "l1" }], [{ householdId: 5, locationId: "l1" }], [null]])("bad ids %j are invalid-argument", async (data) =>
    expect(await code(call("alice", data))).toBe("invalid-argument"));
});

describe("purgeDeleted", () => {
  test("deleted 31 days ago is gone, 29 days ago kept, never deleted kept", async () => {
    await db.doc("households/h1/items/old").set(item("l1", ago(31)));
    await db.doc("households/h1/items/recent").set(item("l1", ago(29)));
    await db.doc("households/h1/items/live").set(item("l1"));
    await db.doc("households/h1/locations/oldloc").set({ name: "o", kind: "box", parentId: null, createdAt: ago(40), updatedAt: ago(31), deletedAt: ago(31) });
    expect(await purgeDeleted(db, none, NOW)).toEqual({ items: 1, locations: 1, failed: 0 });
    const ids = (await db.collection("households/h1/items").get()).docs.map((d) => d.id).sort();
    expect(ids).toEqual(["live", "recent"]);
    expect((await db.doc("households/h1/locations/oldloc").get()).exists).toBe(false);
    expect((await db.doc("households/h1/locations/l1").get()).exists).toBe(true);
  });
  test("450 expired items are all gone in one run", async () => {
    for (let i = 0; i < 450; i += 5) {
      const b = db.batch();
      for (let j = i; j < i + 5; j++) b.set(db.doc(`households/h1/items/e${j}`), item("l1", ago(40)));
      await b.commit();
    }
    expect((await purgeDeleted(db, none, NOW)).items).toBe(450);
    expect((await db.collection("households/h1/items").get()).size).toBe(0);
  });
});

describe("purgeDeleted and files", () => {
  const bucket = () => getStorage().bucket();
  const put = (path: string) => bucket().file(path).save("x", { contentType: "image/jpeg" });
  const exists = async (path: string) => (await bucket().file(path).exists())[0];
  const ref = (path: string) => ({ path, contentType: "image/jpeg", size: 1, originalName: "a.jpg" });
  beforeEach(async () => { await bucket().deleteFiles({ prefix: "households/" }); });

  test("an item trashed 31 days ago is deleted together with its photo, documents and leftover files", async () => {
    const base = "households/h1/items/i1";
    await db.doc(base).set({ ...item("l1", ago(31)), photo: ref(`${base}/p`), documents: [ref(`${base}/d1`)] });
    await Promise.all([put(`${base}/p`), put(`${base}/d1`), put(`${base}/leftover`)]);
    expect(await purgeDeleted(db, bucket(), NOW)).toEqual({ items: 1, locations: 0, failed: 0 });
    expect((await db.doc(base).get()).exists).toBe(false);
    expect(await Promise.all([exists(`${base}/p`), exists(`${base}/d1`), exists(`${base}/leftover`)])).toEqual([false, false, false]);
  });
  test("purging item i1 keeps the files of item i10 and of i1 in another household", async () => {
    await db.doc("households/h1/items/i1").set(item("l1", ago(31)));
    await db.doc("households/h1/items/i10").set(item("l1"));
    await db.doc("households/h2/items/i1").set(item("l1"));
    await Promise.all(["households/h1/items/i1/a", "households/h1/items/i10/a", "households/h2/items/i1/a"].map(put));
    await purgeDeleted(db, bucket(), NOW);
    expect(await Promise.all(["households/h1/items/i1/a", "households/h1/items/i10/a", "households/h2/items/i1/a"].map(exists))).toEqual([false, true, true]);
  });
  test("files of an item trashed 29 days ago, and of a live item, stay", async () => {
    await db.doc("households/h1/items/recent").set(item("l1", ago(29)));
    await db.doc("households/h1/items/live").set(item("l1"));
    await Promise.all(["households/h1/items/recent/a", "households/h1/items/live/a"].map(put));
    expect((await purgeDeleted(db, bucket(), NOW)).items).toBe(0);
    expect(await Promise.all(["households/h1/items/recent/a", "households/h1/items/live/a"].map(exists))).toEqual([true, true]);
  });
  test("when one item's files cannot be deleted its document stays, the rest are purged, and the next run finishes", async () => {
    await db.doc("households/h1/items/bad").set(item("l1", ago(40)));
    await db.doc("households/h1/items/good").set(item("l1", ago(40)));
    await Promise.all(["households/h1/items/bad/a", "households/h1/items/good/a"].map(put));
    const flaky: PurgeBucket = { deleteFiles: (q) => (q.prefix.includes("/bad/") ? Promise.reject(new Error("storage down")) : bucket().deleteFiles(q)) };
    expect(await purgeDeleted(db, flaky, NOW)).toEqual({ items: 1, locations: 0, failed: 1 });
    expect((await db.doc("households/h1/items/bad").get()).exists).toBe(true);
    expect((await db.doc("households/h1/items/good").get()).exists).toBe(false);
    expect(await exists("households/h1/items/bad/a")).toBe(true);
    expect(await purgeDeleted(db, bucket(), NOW)).toEqual({ items: 1, locations: 0, failed: 0 });
    expect((await db.doc("households/h1/items/bad").get()).exists).toBe(false);
    expect(await exists("households/h1/items/bad/a")).toBe(false);
  });
});
