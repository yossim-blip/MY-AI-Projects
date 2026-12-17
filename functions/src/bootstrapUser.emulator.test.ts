import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";
import type { BootstrapRequest } from "@shelvx/shared";
import { allowlistId } from "./accounts";
import { bootstrap, handleBootstrapCall } from "./bootstrapUser";

let db: Firestore;
const req: BootstrapRequest = { displayName: "Dana", locale: "he", timeZone: "Asia/Jerusalem" };
const dana = { uid: "dana", email: "dana@example.com", emailVerified: true };
const eve = { uid: "eve", email: "eve@example.com", emailVerified: true };

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("run through `npm run test:functions`");
  if (getApps().length === 0) initializeApp({ projectId: "demo-shelvx" });
  db = getFirestore();
});
beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-shelvx/databases/(default)/documents`, { method: "DELETE" });
});
const invite = (email: string) =>
  db.doc(`allowlist/${allowlistId(email)}`).set({ email, addedBy: "test", addedAt: Timestamp.now() });

describe("bootstrap", () => {
  test("uninvited user gets no data", async () => {
    expect(await bootstrap(db, eve, req)).toEqual({ status: "not_invited" });
    expect((await db.doc("users/eve").get()).exists).toBe(false);
    expect((await db.collection("households").get()).size).toBe(0);
  });
  test("invited user gets a profile and an owned household", async () => {
    await invite("dana@example.com");
    const result = await bootstrap(db, { uid: "dana", email: " Dana@Example.COM ", emailVerified: true }, req);
    if (result.status !== "ready") throw new Error("expected ready");
    const home = await db.doc(`households/${result.activeHouseholdId}`).get();
    expect(home.data()).toMatchObject({ name: "הבית שלי", ownerUid: "dana", plan: "free", country: null });
    expect((await home.ref.collection("members").doc("dana").get()).data())
      .toMatchObject({ uid: "dana", role: "owner" });
    expect((await db.doc("users/dana").get()).data()).toMatchObject({
      locale: "he", pushEnabled: false, emailEnabled: true,
      marketingOptIn: { granted: false, changedAt: null, textVersion: "" },
    });
  });
  test("unverified email gets verify_email and nothing is written, even if invited", async () => {
    await invite("dana@example.com");
    expect(await bootstrap(db, { ...dana, emailVerified: false }, req)).toEqual({ status: "verify_email" });
    expect((await db.doc("users/dana").get()).exists).toBe(false);
    expect((await db.collection("households").get()).size).toBe(0);
  });
  test("unverified and uninvited does not reveal allowlist status", async () => {
    expect(await bootstrap(db, { ...eve, emailVerified: false }, req)).toEqual({ status: "verify_email" });
  });
  test("English household name for an English user", async () => {
    await invite("dana@example.com");
    const r = await bootstrap(db, dana, { ...req, locale: "en" });
    if (r.status !== "ready") throw new Error("expected ready");
    expect((await db.doc(`households/${r.activeHouseholdId}`).get()).get("name")).toBe("My home");
  });
  test("parallel calls create one household", async () => {
    await invite("dana@example.com");
    const results = await Promise.all([1, 2, 3].map(() => bootstrap(db, dana, req)));
    expect(new Set(results.map((r) => JSON.stringify(r))).size).toBe(1);
    expect((await db.collection("households").get()).size).toBe(1);
  });
  test("existing user stays ready after removal from the allowlist", async () => {
    await invite("dana@example.com");
    const first = await bootstrap(db, dana, req);
    await db.doc(`allowlist/${allowlistId("dana@example.com")}`).delete();
    expect(await bootstrap(db, dana, req)).toEqual(first);
  });
  test("unknown time zone falls back to UTC", async () => {
    await invite("dana@example.com");
    const r = await bootstrap(db, dana, { ...req, timeZone: "Mars/Base" });
    if (r.status !== "ready") throw new Error("expected ready");
    expect((await db.doc(`households/${r.activeHouseholdId}`).get()).get("timeZone")).toBe("UTC");
  });
});

describe("callable validation", () => {
  const auth = (email?: string, verified = true) => ({ uid: "dana", token: { email, email_verified: verified } });
  const call = (a: ReturnType<typeof auth> | undefined, data: unknown) => handleBootstrapCall(db, { auth: a, data });
  test("signed-out caller is unauthenticated", async () => {
    await expect(call(undefined, req)).rejects.toMatchObject({ code: "unauthenticated" });
  });
  test("missing email is invalid-argument", async () => {
    await expect(call(auth(undefined), req)).rejects.toMatchObject({ code: "invalid-argument" });
  });
  test("unsupported locale is invalid-argument", async () => {
    await expect(call(auth("dana@example.com"), { ...req, locale: "es" })).rejects.toMatchObject({ code: "invalid-argument" });
  });
  test.each(["   ", "x".repeat(81), 5])("displayName %j is invalid-argument", async (displayName) => {
    await expect(call(auth("dana@example.com"), { ...req, displayName })).rejects.toMatchObject({ code: "invalid-argument" });
  });
  test("callable passes the token's email_verified flag through", async () => {
    await invite("dana@example.com");
    expect(await call(auth("dana@example.com", false), req)).toEqual({ status: "verify_email" });
  });
  test("valid call trims the display name", async () => {
    await invite("dana@example.com");
    const r = await call(auth("dana@example.com"), { ...req, displayName: "  Dana  " });
    expect(r.status).toBe("ready");
    expect((await db.doc("users/dana").get()).get("displayName")).toBe("Dana");
  });
});
