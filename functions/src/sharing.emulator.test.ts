import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createHash } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";
import { INVITE_DAYS, MAX_PENDING_INVITES, isInviteToken } from "@shelvx/shared";
import { allowlistId } from "./accounts";
import { accept, create, handleAcceptInviteCall, handleCreateInviteCall, list, preview, purgeInvites, revoke } from "./invites";
import { handleRemoveMemberCall, leave, remove, transfer } from "./members";

let db: Firestore;
const NOW = new Date("2026-12-17T10:00:00Z");
const later = (days: number, ms = 0) => new Date(NOW.getTime() + days * 86_400_000 + ms);
const profileReq = { displayName: "Noa", locale: "he" as const, timeZone: "Asia/Jerusalem" };
const person = (uid: string, emailVerified = true) => ({ uid, email: `${uid}@example.com`, emailVerified });

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("run through `npm run test:functions`");
  if (getApps().length === 0) initializeApp({ projectId: "demo-shelvx" });
  db = getFirestore();
});

/** h1: alice (owner), bob. bob-home: bob. carol has her own home, eve too. */
async function home(id: string, owner: string, members: string[] = []) {
  await db.doc(`households/${id}`).set({ name: `Home ${id}`, ownerUid: owner, timeZone: "UTC", createdAt: Timestamp.now(), country: null, plan: "free" });
  for (const uid of [owner, ...members]) await db.doc(`households/${id}/members/${uid}`).set({ uid, role: uid === owner ? "owner" : "member", displayName: `Name ${uid}`, joinedAt: Timestamp.now() });
}
const profile = (uid: string, active: string) => db.doc(`users/${uid}`).set({
  displayName: `Name ${uid}`, locale: "en", activeHouseholdId: active, pushEnabled: false, emailEnabled: true,
  marketingOptIn: { granted: false, changedAt: null, textVersion: "" },
});
beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-shelvx/databases/(default)/documents`, { method: "DELETE" });
  await home("h1", "alice", ["bob"]); await home("bob-home", "bob"); await home("carol-home", "carol");
  await profile("alice", "h1"); await profile("bob", "h1"); await profile("carol", "carol-home");
});
const active = async (uid: string) => (await db.doc(`users/${uid}`).get()).get("activeHouseholdId") as string;
const isMember = async (hid: string, uid: string) => (await db.doc(`households/${hid}/members/${uid}`).get()).exists;
async function newInvite(now = NOW) {
  const r = await create(db, "alice", "h1", now);
  if (r.status !== "created") throw new Error(r.status);
  return r;
}

describe("creating, listing and cancelling invitations", () => {
  test("the code is returned once and only its hash is stored, for seven days", async () => {
    const r = await newInvite();
    expect(isInviteToken(r.token)).toBe(true);
    expect(r.expiresAtMs).toBe(later(INVITE_DAYS).getTime());
    const all = await db.collection("invites").get();
    expect(all.size).toBe(1);
    expect(all.docs[0]!.id).toBe(createHash("sha256").update(r.token).digest("hex"));
    expect(JSON.stringify(all.docs[0]!.data())).not.toContain(r.token);
    expect(all.docs[0]!.data()).toMatchObject({ householdId: "h1", createdBy: "alice", usedAt: null });
  });
  test("only the owner creates, lists and cancels", async () => {
    const r = await newInvite();
    for (const uid of ["bob", "carol"]) {
      await expect(create(db, uid, "h1", NOW)).rejects.toMatchObject({ code: "permission-denied" });
      await expect(list(db, uid, "h1", NOW)).rejects.toMatchObject({ code: "permission-denied" });
      await expect(revoke(db, uid, "h1", r.id)).rejects.toMatchObject({ code: "permission-denied" });
    }
    await expect(handleCreateInviteCall(db, { data: { householdId: "h1" } })).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(handleCreateInviteCall(db, { auth: { uid: "alice", token: {} }, data: { householdId: "a/b" } })).rejects.toMatchObject({ code: "invalid-argument" });
  });
  test("at most ten wait at once; expired and used ones do not count", async () => {
    for (let i = 0; i < MAX_PENDING_INVITES; i++) await newInvite();
    expect(await create(db, "alice", "h1", NOW)).toEqual({ status: "too_many" });
    expect((await create(db, "alice", "h1", later(INVITE_DAYS))).status).toBe("created");
  });
  test("ten parallel presses cannot pass the limit", async () => {
    for (let i = 0; i < MAX_PENDING_INVITES - 1; i++) await newInvite();
    const out = await Promise.all([1, 2, 3].map(() => create(db, "alice", "h1", NOW)));
    expect(out.filter((r) => r.status === "created")).toHaveLength(1);
  });
  test("the list holds waiting invitations only, without codes", async () => {
    const used = await newInvite();
    await accept(db, person("carol"), used.token, profileReq, NOW);
    const waiting = await newInvite();
    const out = await list(db, "alice", "h1", NOW);
    expect(out).toEqual([{ id: waiting.id, createdAtMs: NOW.getTime(), expiresAtMs: waiting.expiresAtMs }]);
    expect(await list(db, "alice", "h1", later(INVITE_DAYS))).toEqual([]);
  });
  test("a cancelled invitation is invalid; cancelling twice is fine; another household's cannot be cancelled", async () => {
    const r = await newInvite();
    await expect(revoke(db, "carol", "carol-home", r.id)).rejects.toMatchObject({ code: "permission-denied" });
    await revoke(db, "alice", "h1", r.id);
    await revoke(db, "alice", "h1", r.id);
    expect(await accept(db, person("carol"), r.token, profileReq, NOW)).toEqual({ status: "invalid" });
  });
  test("invitations are purged 30 days after they expire", async () => {
    await newInvite();
    expect(await purgeInvites(db, later(INVITE_DAYS + 29))).toBe(0);
    expect(await purgeInvites(db, later(INVITE_DAYS + 31))).toBe(1);
  });
});

describe("accepting", () => {
  test("works once: the person joins and the household becomes active; the next person gets `used`", async () => {
    const { token } = await newInvite();
    expect(await preview(db, "carol", token, NOW)).toEqual({ status: "valid", householdName: "Home h1", inviterName: "Name alice" });
    expect(await accept(db, person("carol"), token, profileReq, NOW)).toEqual({ status: "joined", householdId: "h1" });
    expect((await db.doc("households/h1/members/carol").get()).data()).toMatchObject({ uid: "carol", role: "member", displayName: "Name carol" });
    expect(await active("carol")).toBe("h1");
    expect(await isMember("carol-home", "carol")).toBe(true);
    expect(await preview(db, "dave", token, NOW)).toEqual({ status: "used" });
    expect(await accept(db, person("dave"), token, profileReq, NOW)).toEqual({ status: "used" });
    expect((await db.doc("users/dave").get()).exists).toBe(false);
  });
  test("two people at the same moment: exactly one joins", async () => {
    const { token } = await newInvite();
    const out = await Promise.all(["dave", "erin"].map((u) => accept(db, person(u), token, profileReq, NOW)));
    expect(out.map((r) => r.status).sort()).toEqual(["joined", "used"]);
    expect((await db.collection("households/h1/members").get()).size).toBe(3);
  });
  test("valid until just before seven days, expired from then on", async () => {
    const { token } = await newInvite();
    expect(await preview(db, "carol", token, later(INVITE_DAYS))).toEqual({ status: "expired" });
    expect(await accept(db, person("carol"), token, profileReq, later(INVITE_DAYS))).toEqual({ status: "expired" });
    expect((await accept(db, person("carol"), token, profileReq, later(INVITE_DAYS, -1))).status).toBe("joined");
  });
  test("an unknown or malformed code is invalid", async () => {
    for (const bad of ["A".repeat(43), "short", ""]) {
      expect(await preview(db, "carol", bad, NOW)).toEqual({ status: "invalid" });
      expect(await accept(db, person("carol"), bad, profileReq, NOW)).toEqual({ status: "invalid" });
    }
  });
  test("a new person who is not on the beta list gets a profile, an own household and a place on the list", async () => {
    const { token } = await newInvite();
    expect((await accept(db, person("noa"), token, profileReq, NOW)).status).toBe("joined");
    expect((await db.doc("users/noa").get()).data()).toMatchObject({ displayName: "Noa", locale: "he", activeHouseholdId: "h1", pushEnabled: false, emailEnabled: true });
    const own = await db.collection("households").where("ownerUid", "==", "noa").get();
    expect(own.size).toBe(1);
    expect(own.docs[0]!.data()).toMatchObject({ name: "הבית שלי", timeZone: "Asia/Jerusalem", plan: "free" });
    expect((await db.doc(`households/h1/members/noa`).get()).get("displayName")).toBe("Noa");
    expect((await db.doc(`allowlist/${allowlistId("noa@example.com")}`).get()).data()).toMatchObject({ email: "noa@example.com", addedBy: "alice" });
  });
  test("an unverified email writes nothing and keeps the invitation", async () => {
    const { token } = await newInvite();
    expect(await accept(db, person("noa", false), token, profileReq, NOW)).toEqual({ status: "verify_email" });
    expect((await db.doc("users/noa").get()).exists).toBe(false);
    expect((await accept(db, person("noa"), token, profileReq, NOW)).status).toBe("joined");
  });
  test("a member who opens a link keeps it usable for someone else", async () => {
    const { token } = await newInvite();
    expect(await preview(db, "bob", token, NOW)).toEqual({ status: "already_member", householdId: "h1", householdName: "Home h1" });
    expect(await accept(db, person("bob"), token, profileReq, NOW)).toEqual({ status: "already_member", householdId: "h1" });
    expect((await accept(db, person("carol"), token, profileReq, NOW)).status).toBe("joined");
  });
  test("accepting again after a lost answer succeeds, but not after being removed", async () => {
    const { token } = await newInvite();
    await accept(db, person("carol"), token, profileReq, NOW);
    expect((await accept(db, person("carol"), token, profileReq, NOW)).status).toBe("already_member");
    await remove(db, "alice", "h1", "carol");
    expect(await accept(db, person("carol"), token, profileReq, NOW)).toEqual({ status: "used" });
    expect(await isMember("h1", "carol")).toBe(false);
  });
  test("bad calls are refused", async () => {
    const auth = { uid: "noa", token: { email: "noa@example.com", email_verified: true } };
    await expect(handleAcceptInviteCall(db, { data: {} })).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(handleAcceptInviteCall(db, { auth, data: { token: "x", displayName: " ", locale: "he" } })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(handleAcceptInviteCall(db, { auth, data: { token: "x", displayName: "Noa", locale: "xx" } })).rejects.toMatchObject({ code: "invalid-argument" });
  });
});

describe("removing a member", () => {
  test("the member loses the household and moves to another one they belong to", async () => {
    await remove(db, "alice", "h1", "bob");
    expect(await isMember("h1", "bob")).toBe(false);
    expect(await active("bob")).toBe("bob-home");
    await remove(db, "alice", "h1", "bob"); // again: no error, no change
    expect(await active("bob")).toBe("bob-home");
  });
  test("someone left with no household gets a new empty one, in their language", async () => {
    await db.recursiveDelete(db.doc("households/bob-home"));
    await remove(db, "alice", "h1", "bob");
    const own = await db.collection("households").where("ownerUid", "==", "bob").get();
    expect(own.size).toBe(1);
    expect(own.docs[0]!.data()).toMatchObject({ name: "My home", plan: "free", timeZone: "UTC" });
    expect(await active("bob")).toBe(own.docs[0]!.id);
    expect((await own.docs[0]!.ref.collection("members").doc("bob").get()).data()).toMatchObject({ role: "owner", displayName: "Name bob" });
  });
  test("an active household elsewhere stays", async () => {
    await home("cabin", "dana", ["bob"]);
    await profile("bob", "cabin");
    await remove(db, "alice", "h1", "bob");
    expect(await active("bob")).toBe("cabin");
  });
  test("only the owner removes, and never themself", async () => {
    await expect(remove(db, "bob", "h1", "alice")).rejects.toMatchObject({ code: "permission-denied" });
    await expect(remove(db, "carol", "h1", "bob")).rejects.toMatchObject({ code: "permission-denied" });
    await expect(remove(db, "alice", "h1", "alice")).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(handleRemoveMemberCall(db, { data: {} })).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(handleRemoveMemberCall(db, { auth: { uid: "alice", token: {} }, data: { householdId: "h1", uid: "a/b" } })).rejects.toMatchObject({ code: "invalid-argument" });
  });
});

describe("leaving and handing over", () => {
  test("a member leaves; leaving again is fine", async () => {
    expect(await leave(db, "bob", "h1")).toEqual({ status: "left" });
    expect(await leave(db, "bob", "h1")).toEqual({ status: "left" });
    expect(await active("bob")).toBe("bob-home");
  });
  test("an owner with members must hand over; a sole owner cannot leave", async () => {
    expect(await leave(db, "alice", "h1")).toEqual({ status: "must_transfer" });
    expect(await leave(db, "carol", "carol-home")).toEqual({ status: "sole_owner" });
    expect(await isMember("h1", "alice")).toBe(true);
  });
  test("a transfer swaps the roles, cancels waiting invitations and lets the former owner leave", async () => {
    const { token } = await newInvite();
    expect(await transfer(db, "alice", "h1", "bob")).toEqual({ status: "transferred" });
    expect((await db.doc("households/h1").get()).get("ownerUid")).toBe("bob");
    expect((await db.doc("households/h1/members/bob").get()).get("role")).toBe("owner");
    expect((await db.doc("households/h1/members/alice").get()).get("role")).toBe("member");
    expect(await accept(db, person("carol"), token, profileReq, NOW)).toEqual({ status: "invalid" });
    await expect(create(db, "alice", "h1", NOW)).rejects.toMatchObject({ code: "permission-denied" });
    expect(await leave(db, "alice", "h1")).toEqual({ status: "left" });
  });
  test("ownership goes only from the owner to another current member", async () => {
    expect(await transfer(db, "alice", "h1", "carol")).toEqual({ status: "not_member" });
    await expect(transfer(db, "bob", "h1", "bob")).rejects.toMatchObject({ code: "permission-denied" });
    await expect(transfer(db, "alice", "h1", "alice")).rejects.toMatchObject({ code: "failed-precondition" });
  });
  test("two parallel transfers leave exactly one owner", async () => {
    await home("h2", "alice", ["bob", "carol"]);
    await Promise.allSettled([transfer(db, "alice", "h2", "bob"), transfer(db, "alice", "h2", "carol")]);
    const owners = (await db.collection("households/h2/members").where("role", "==", "owner").get()).docs.map((d) => d.id);
    expect(owners).toEqual([(await db.doc("households/h2").get()).get("ownerUid")]);
  });
  test("a transfer and a removal of the same person cannot leave the household without an owner", async () => {
    await Promise.allSettled([transfer(db, "alice", "h1", "bob"), remove(db, "alice", "h1", "bob")]);
    expect(await isMember("h1", (await db.doc("households/h1").get()).get("ownerUid"))).toBe(true);
  });
});
