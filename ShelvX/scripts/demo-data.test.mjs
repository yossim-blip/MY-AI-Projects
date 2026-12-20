import assert from "node:assert/strict";
import { test } from "node:test";
import { assertLocalEmulator, buildDemoData, seedDemo } from "./demo-data.mjs";

const ok = { FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080", FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099" };

test("accepts local emulators and the demo project", () => {
  assert.doesNotThrow(() => assertLocalEmulator(ok));
  assert.doesNotThrow(() => assertLocalEmulator({ ...ok, GCLOUD_PROJECT: "demo-shelvx" }));
});
test("refuses when an emulator host is missing or not local", () => {
  assert.throws(() => assertLocalEmulator({}), /emulator/i);
  assert.throws(() => assertLocalEmulator({ ...ok, FIRESTORE_EMULATOR_HOST: "firestore.example.com:8080" }), /local/i);
  assert.throws(() => assertLocalEmulator({ ...ok, FIREBASE_AUTH_EMULATOR_HOST: "10.0.0.5:9099" }), /local/i);
});
test("refuses any project other than demo-shelvx", () => {
  assert.throws(() => assertLocalEmulator({ ...ok, GCLOUD_PROJECT: "my-real-project" }), /demo-shelvx/);
  assert.throws(() => assertLocalEmulator({ ...ok, GOOGLE_CLOUD_PROJECT: "my-real-project" }), /demo-shelvx/);
});

test("demo data: 40 items in Hebrew and English with every warranty state", () => {
  const { locations, items } = buildDemoData();
  assert.equal(items.length, 40);
  assert.ok(locations.some((l) => /[֐-׿]/.test(l.name)) && locations.some((l) => /^[A-Za-z]/.test(l.name)));
  assert.ok(items.some((i) => /[֐-׿]/.test(i.name)) && items.some((i) => /^[A-Za-z]/.test(i.name)));
  const days = items.map((i) => i.warrantyDays);
  assert.ok(days.some((d) => d === null), "no warranty");
  assert.ok(days.some((d) => d !== null && d < 0), "expired");
  assert.ok(days.some((d) => d !== null && d >= 0 && d <= 30), "expiring soon");
  assert.ok(days.some((d) => d !== null && d > 30), "active");
});
test("demo data: every item points at a location, locations form a tree, keys are unique", () => {
  const { locations, items } = buildDemoData();
  const keys = new Set(locations.map((l) => l.key));
  assert.equal(keys.size, locations.length);
  for (const l of locations) assert.ok(l.parentKey === null || keys.has(l.parentKey));
  for (const i of items) assert.ok(keys.has(i.locationKey), i.name);
  assert.equal(new Set(items.map((i) => i.key)).size, items.length);
});

test("seeded documents are stamped with the current time, so an open app picks them up", async () => {
  const written = [];
  const doc = (path) => ({ path, collection: (n) => ({ doc: (id) => ({ path: `${path}/${n}/${id}` }) }) });
  const db = { doc, batch: () => ({ set: (_ref, data) => written.push(data), commit: async () => {} }) };
  const now = new Date("2026-12-17T10:00:00Z");
  await seedDemo(db, "h1", "u1", now);
  assert.equal(written.length, 52);
  for (const d of written) assert.equal(d.updatedAt.toMillis(), now.getTime());
});
