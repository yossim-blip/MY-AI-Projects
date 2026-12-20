import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { DocumentReference, Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";
import { MAX_REPORTS_PER_DAY, type AdminAction, type AdminActions } from "@shelvx/shared";
import { park, restore } from "./access";
import { allowlistId } from "./accounts";
import { runAdmin, type AdminDeps } from "./admin/run";
import { bootstrap } from "./bootstrapUser";
import { approve, cancelDeletion, continueDeletions, remindAdmins, requestDeletion } from "./deletions";
import { accept, create, list } from "./invites";
import { remove, transfer } from "./members";
import { handleReportCall, purgeReports } from "./reports";

let db: Firestore;
const NOW = new Date("2026-12-17T10:00:00Z");
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const who = { displayName: "Noa", locale: "he" as const, timeZone: "Asia/Jerusalem" };

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("run through `npm run test:functions`");
  if (getApps().length === 0) initializeApp({ projectId: "demo-shelvx" });
  db = getFirestore();
});

interface FakeUser { uid: string; email: string; emailVerified: boolean; disabled: boolean; admin: boolean; password: boolean }
let users: Map<string, FakeUser>;
let files: Map<string, number>;
let mails: { to: string; subject: string; text: string }[];
let deps: AdminDeps;

/** h1: alice (owner), bob. bob-home: bob. root is the administrator with a home of their own. */
async function home(id: string, owner: string, members: string[] = []) {
  await db.doc(`households/${id}`).set({ name: `Secret home ${id}`, ownerUid: owner, timeZone: "Asia/Jerusalem", createdAt: Timestamp.now(), country: null, plan: "free" });
  for (const [n, uid] of [owner, ...members].entries()) await db.doc(`households/${id}/members/${uid}`).set({ uid, role: n === 0 ? "owner" : "member", displayName: `Name ${uid}`, joinedAt: Timestamp.fromMillis(1000 + n) });
  await db.doc(`households/${id}/items/i1`).set({ name: `Secret item ${id}`, locationId: "l1", deletedAt: null });
  await db.doc(`households/${id}/locations/l1`).set({ name: "Secret shelf", deletedAt: null });
  await db.doc(`households/${id}/reminders/r1`).set({ sentAt: Timestamp.now() });
  files.set(`households/${id}/items/i1/f1`, 100);
}
async function person(uid: string, active: string, over: Partial<FakeUser> = {}) {
  const email = `${uid}@example.com`;
  users.set(uid, { uid, email, emailVerified: true, disabled: false, admin: false, password: true, ...over });
  await db.doc(`users/${uid}`).set({ displayName: `Name ${uid}`, locale: "en", activeHouseholdId: active, pushEnabled: false, emailEnabled: true, marketingOptIn: { granted: false, changedAt: null, textVersion: "" } });
  await db.doc(`users/${uid}/devices/d1`).set({ fcmToken: "t", lastSeenAt: Timestamp.now() });
  await db.doc(`allowlist/${allowlistId(email)}`).set({ email, addedBy: "x", addedAt: Timestamp.now() });
}
beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-shelvx/databases/(default)/documents`, { method: "DELETE" });
  users = new Map(); files = new Map(); mails = [];
  const row = (u: FakeUser) => ({ uid: u.uid, email: u.email, emailVerified: u.emailVerified, disabled: u.disabled, admin: u.admin, hasPassword: u.password, createdAtMs: 1, lastSignInAtMs: 2 });
  deps = {
    appUrl: "https://app.example", emulated: false,
    mail: { send: async (m) => { mails.push(m); } },
    push: { send: async () => "sent" },
    accounts: async (uids) => new Map(uids.flatMap((u) => { const x = users.get(u); return x && !x.disabled ? [[u, { email: x.emailVerified ? x.email : null, validAfter: 0 }] as const] : []; })),
    auth: {
      get: async (uid) => { const u = users.get(uid); return u ? row(u) : null; },
      page: async () => ({ users: [...users.values()].map(row), next: undefined }),
      setDisabled: async (uid, disabled) => { const u = users.get(uid); if (u) u.disabled = disabled; },
      remove: async (uid) => { users.delete(uid); },
      link: async (kind, email) => `https://auth.example/${kind}/${email}`,
    },
    bucket: {
      deleteFiles: async ({ prefix }) => { for (const k of files.keys()) if (k.startsWith(prefix)) files.delete(k); },
      sizes: async (prefix) => [...files].filter(([k]) => k.startsWith(prefix)).map(([, n]) => n),
    },
  };
  await home("h1", "alice", ["bob"]); await home("bob-home", "bob"); await home("root-home", "root");
  await person("alice", "h1"); await person("bob", "h1"); await person("root", "root-home", { admin: true });
  await db.doc("admins/root").set({ addedAt: Timestamp.now() });
});
const member = async (hid: string, uid: string) => (await db.doc(`households/${hid}/members/${uid}`).get()).data();
const exists = async (path: string) => (await db.doc(path).get()).exists;
const profile = async (uid: string) => (await db.doc(`users/${uid}`).get()).data()!;
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string }) => e.code);
const token = (over = {}) => ({ admin: true, email: "root@example.com", auth_time: NOW.getTime() / 1000, firebase: { sign_in_provider: "google.com" }, ...over });
const asAdmin = <A extends AdminAction>(action: A, input: AdminActions[A]["in"], uid = "root", over = {}) =>
  runAdmin(db, deps, { auth: { uid, token: token(over) }, data: { action, ...input } }, NOW) as Promise<AdminActions[A]["out"]>;
const request = (uid: string, input: object, at = NOW) => requestDeletion(db, { auth: { uid, token: { auth_time: at.getTime() / 1000 } }, data: input }, at);
const cancel = (uid: string, input: object) => cancelDeletion(db, { auth: { uid, token: {} }, data: input }, NOW);

describe("parking access", () => {
  test("every membership goes at once and comes back with its role and joining date", async () => {
    await park(db, "bob", "suspended");
    expect(await member("h1", "bob")).toBeUndefined();
    expect(await member("bob-home", "bob")).toBeUndefined();
    await restore(db, "bob", "suspended");
    expect(await member("h1", "bob")).toEqual({ uid: "bob", role: "member", displayName: "Name bob", joinedAt: Timestamp.fromMillis(1001) });
    expect(await member("bob-home", "bob")).toMatchObject({ role: "owner" });
    expect((await profile("bob")).activeHouseholdId).toBe("h1");
    expect(await exists("parked/bob")).toBe(false);
  });
  test("with two reasons, access returns only when both are gone", async () => {
    await park(db, "bob", "deletion"); await park(db, "bob", "suspended"); await park(db, "bob", "suspended");
    await restore(db, "bob", "deletion");
    expect(await member("h1", "bob")).toBeUndefined();
    await restore(db, "bob", "suspended");
    expect(await member("h1", "bob")).toBeDefined();
  });
  test("a household deleted meanwhile is skipped; with none left there is a new one", async () => {
    await park(db, "bob", "suspended");
    await db.doc("households/h1").delete();
    await restore(db, "bob", "suspended");
    expect((await profile("bob")).activeHouseholdId).toBe("bob-home");
    await park(db, "bob", "suspended");
    await db.doc("households/bob-home").delete();
    await restore(db, "bob", "suspended");
    const { activeHouseholdId } = await profile("bob");
    expect(await member(activeHouseholdId, "bob")).toMatchObject({ role: "owner" });
    expect((await db.doc(`households/${activeHouseholdId}`).get()).get("timeZone")).toBe("Asia/Jerusalem");
  });
  test("with a token that still works, a parked owner cannot invite, hand over or join", async () => {
    const invite = await create(db, "bob", "bob-home", NOW);
    if (invite.status !== "created") throw new Error();
    await park(db, "alice", "suspended");
    expect(await code(create(db, "alice", "h1", NOW))).toBe("permission-denied");
    expect(await code(list(db, "alice", "h1", NOW))).toBe("permission-denied");
    expect(await code(transfer(db, "alice", "h1", "bob"))).toBe("permission-denied");
    expect(await code(accept(db, { uid: "alice", email: "alice@example.com", emailVerified: true }, invite.token, who, NOW))).toBe("permission-denied");
  });
});

describe("parked people and others", () => {
  test("someone suspended before their first start gets no household with a token that still works", async () => {
    const eve = { uid: "eve", email: "eve@example.com", emailVerified: true };
    await db.doc(`allowlist/${allowlistId(eve.email)}`).set({ email: eve.email });
    await park(db, "eve", "suspended");
    expect(await code(bootstrap(db, eve, who))).toBe("permission-denied");
    expect(await exists("users/eve")).toBe(false);
    await restore(db, "eve", "suspended");
    expect(await bootstrap(db, eve, who)).toMatchObject({ status: "ready" });
  });
  test("a deleted person cannot come back with a token that still works", async () => {
    const bob = { uid: "bob", email: "bob@example.com", emailVerified: true };
    const invite = await create(db, "alice", "h1", NOW);
    if (invite.status !== "created") throw new Error();
    await request("bob", { type: "account" });
    await approve(db, deps, "account_bob", "root", NOW);
    expect(await code(accept(db, bob, invite.token, who, NOW))).toBe("permission-denied");
    await db.doc(`allowlist/${allowlistId(bob.email)}`).set({ email: bob.email });
    expect(await code(bootstrap(db, bob, who))).toBe("permission-denied");
    expect(await exists("users/bob")).toBe(false);
  });
  test("a person removed while their access was closed does not return to that household", async () => {
    await park(db, "bob", "deletion");
    await remove(db, "alice", "h1", "bob");
    await restore(db, "bob", "deletion");
    expect(await member("h1", "bob")).toBeUndefined();
    expect((await profile("bob")).activeHouseholdId).toBe("bob-home");
  });
});

describe("account deletion", () => {
  test("needs a recent sign-in, and an owner of a shared household hands over first", async () => {
    const old = { auth: { uid: "bob", token: { auth_time: NOW.getTime() / 1000 - 301 } }, data: { type: "account" } };
    expect(await requestDeletion(db, old, NOW)).toEqual({ status: "reauth" });
    expect(await request("alice", { type: "account" })).toEqual({ status: "must_transfer" });
    expect(await member("h1", "alice")).toBeDefined();
    expect(await exists("deletionRequests/account_alice")).toBe(false);
  });
  test("asking closes access and cancelling opens it again", async () => {
    await create(db, "bob", "bob-home", NOW);
    expect(await request("bob", { type: "account" })).toEqual({ status: "requested" });
    expect(await request("bob", { type: "account" })).toEqual({ status: "requested" });
    expect(await member("h1", "bob")).toBeUndefined();
    expect((await profile("bob")).deletionRequestedAt).toBeDefined();
    expect((await db.collection("invites").get()).size).toBe(0);
    expect(await cancel("bob", { type: "account" })).toEqual({ status: "cancelled" });
    expect(await member("bob-home", "bob")).toBeDefined();
    expect((await profile("bob")).deletionRequestedAt).toBeUndefined();
    // The first answer may be lost on a weak connection: asking again must not say that the account is being deleted.
    expect(await cancel("bob", { type: "account" })).toEqual({ status: "cancelled" });
    expect(await cancel("alice", { type: "account" })).toEqual({ status: "too_late" }); // there is no request
  });
  test("after approval everything of the person is gone, and nothing of others", async () => {
    await db.collection("errorReports").add({ uid: "bob" });
    await db.collection("outbox").add({ uid: "bob", householdId: "h1", status: "failed" });
    await request("bob", { type: "account" });
    expect(await asAdmin("approve", { id: "account_bob" })).toEqual({ status: "completed" });
    for (const p of ["users/bob", "users/bob/devices/d1", "parked/bob", "households/bob-home", "households/bob-home/items/i1", "households/bob-home/locations/l1", "households/bob-home/reminders/r1", `allowlist/${allowlistId("bob@example.com")}`]) expect(await exists(p), p).toBe(false);
    expect(users.has("bob")).toBe(false);
    expect([...files.keys()].sort()).toEqual(["households/h1/items/i1/f1", "households/root-home/items/i1/f1"]);
    expect((await db.collection("errorReports").get()).size + (await db.collection("outbox").get()).size).toBe(0);
    expect(await exists("households/h1/items/i1")).toBe(true);
    expect(await member("h1", "alice")).toBeDefined();
    const done = (await db.doc("deletionRequests/account_bob").get()).data()!;
    expect(done).toMatchObject({ status: "completed", decidedBy: "root" });
    expect(JSON.stringify(done)).not.toContain("bob@example.com");
  });
  test("approving and cancelling at the same moment has one result", async () => {
    await request("bob", { type: "account" });
    const [a, c] = await Promise.all([approve(db, deps, "account_bob", "root", NOW), cancel("bob", { type: "account" })]);
    if (c.status === "cancelled") {
      expect(a.status).toBe("cancelled");
      expect(await member("h1", "bob")).toBeDefined();
      expect(users.has("bob")).toBe(true);
    } else {
      expect(a.status).toBe("completed");
      expect(users.has("bob")).toBe(false);
    }
  });
  test("a deletion that stopped halfway stays closed and is finished by the next run", async () => {
    await request("bob", { type: "account" });
    const ok = deps.bucket.deleteFiles;
    deps.bucket.deleteFiles = async () => { throw Object.assign(new Error("x"), { code: "unavailable" }); };
    expect(await asAdmin("approve", { id: "account_bob" })).toEqual({ status: "approved" });
    expect((await asAdmin("deletions", {}))[0]).toMatchObject({ status: "approved", problem: "unavailable" });
    expect(users.get("bob")!.disabled).toBe(true);
    expect(await cancel("bob", { type: "account" })).toEqual({ status: "too_late" });
    expect(await exists("households/bob-home")).toBe(true);
    deps.bucket.deleteFiles = ok;
    await continueDeletions(db, deps);
    expect(await exists("households/bob-home")).toBe(false);
    expect(users.has("bob")).toBe(false);
    expect((await db.doc("deletionRequests/account_bob").get()).get("status")).toBe("completed");
  });
  test("a failure while the records are deleted leaves nothing behind after the next run", async () => {
    await request("bob", { type: "account" });
    // What the SDK does when its query fails: the given document is deleted all the same, and then it rejects.
    const spy = vi.spyOn(db, "recursiveDelete").mockImplementationOnce(async (ref) => {
      if (ref instanceof DocumentReference) await ref.delete();
      throw Object.assign(new Error("x"), { code: "unavailable" });
    });
    expect((await approve(db, deps, "account_bob", "root", NOW)).status).toBe("approved");
    spy.mockRestore();
    await continueDeletions(db, deps);
    for (const p of ["items/i1", "locations/l1", "reminders/r1"]) expect(await exists(`households/bob-home/${p}`), p).toBe(false);
    expect((await db.doc("deletionRequests/account_bob").get()).get("status")).toBe("completed");
  });
  test("two runs at once finish the same deletion", async () => {
    await request("bob", { type: "account" });
    await Promise.all([approve(db, deps, "account_bob", "root", NOW), approve(db, deps, "account_bob", "root", NOW)]);
    await continueDeletions(db, deps);
    expect((await db.doc("deletionRequests/account_bob").get()).get("status")).toBe("completed");
    expect(await exists("households/bob-home")).toBe(false);
    expect(await exists("households/h1/items/i1")).toBe(true);
  });
  test("a suspended owner of a shared household cannot get around handing it over", async () => {
    await park(db, "alice", "suspended");
    expect(await request("alice", { type: "account" })).toEqual({ status: "must_transfer" });
  });
  test("a waiting household request goes with its household, or with its former owner", async () => {
    await request("bob", { type: "household", householdId: "bob-home" });
    await request("bob", { type: "account" });
    await approve(db, deps, "account_bob", "root", NOW);
    expect((await db.doc("deletionRequests/household_bob-home").get()).get("status")).toBe("completed");

    await home("carol-home", "carol"); await person("carol", "carol-home");
    await request("carol", { type: "household", householdId: "carol-home" });
    await request("carol", { type: "account" });
    await db.doc("households/carol-home/members/alice").set({ uid: "alice", role: "member", displayName: "A", joinedAt: Timestamp.now() });
    await approve(db, deps, "account_carol", "root", NOW);
    expect((await db.doc("deletionRequests/household_carol-home").get()).get("status")).toBe("cancelled");
    expect((await db.doc("households/carol-home").get()).data()).toMatchObject({ ownerUid: "alice" });
    expect((await db.doc("households/carol-home").get()).get("deletionRequestedAt")).toBeUndefined();
  });
  test("a household that has other people after all is handed to them instead of deleted", async () => {
    await request("bob", { type: "account" });
    await db.doc("households/bob-home/members/carol").set({ uid: "carol", role: "member", displayName: "C", joinedAt: Timestamp.now() });
    await approve(db, deps, "account_bob", "root", NOW);
    expect((await db.doc("households/bob-home").get()).get("ownerUid")).toBe("carol");
    expect(await member("bob-home", "carol")).toMatchObject({ role: "owner" });
    expect(await exists("households/bob-home/items/i1")).toBe(true);
  });
  test("administrators do not approve their own account", async () => {
    await request("root", { type: "account" });
    expect(await asAdmin("approve", { id: "account_root" })).toEqual({ status: "own_account" });
    expect(users.has("root")).toBe(true);
  });
});

describe("household deletion", () => {
  test("nobody joins or returns to a household while it is being deleted", async () => {
    const invite = await create(db, "alice", "h1", NOW);
    if (invite.status !== "created") throw new Error();
    await home("carol-home", "carol"); await person("carol", "carol-home");
    await park(db, "bob", "suspended");
    await request("alice", { type: "household", householdId: "h1" });
    const ok = deps.bucket.deleteFiles;
    let joined: unknown;
    deps.bucket.deleteFiles = async (q) => { // the slow part
      joined = await accept(db, { uid: "carol", email: "carol@example.com", emailVerified: true }, invite.token, who, NOW);
      await restore(db, "bob", "suspended");
      await ok(q);
    };
    expect((await approve(db, deps, "household_h1", "root", NOW)).status).toBe("completed");
    expect(joined).toEqual({ status: "invalid" });
    expect((await profile("carol")).activeHouseholdId).toBe("carol-home");
    expect((await profile("bob")).activeHouseholdId).toBe("bob-home");
    expect(await exists("households/h1/members/bob")).toBe(false);
  });
  test("only the owner asks and cancels; members keep working meanwhile", async () => {
    expect(await code(request("bob", { type: "household", householdId: "h1" }))).toBe("permission-denied");
    expect(await request("alice", { type: "household", householdId: "h1" })).toEqual({ status: "requested" });
    expect(await member("h1", "bob")).toBeDefined();
    expect((await db.doc("households/h1").get()).get("deletionRequestedAt")).toBeDefined();
    expect(await code(cancel("bob", { type: "household", householdId: "h1" }))).toBe("permission-denied");
    expect(await cancel("alice", { type: "household", householdId: "h1" })).toEqual({ status: "cancelled" });
    expect((await db.doc("households/h1").get()).get("deletionRequestedAt")).toBeUndefined();
  });
  test("after approval each member has another home and nothing is left", async () => {
    await create(db, "alice", "h1", NOW);
    await request("alice", { type: "household", householdId: "h1" });
    expect(await asAdmin("approve", { id: "household_h1" })).toEqual({ status: "completed" });
    expect(await exists("households/h1")).toBe(false);
    expect((await db.collection("households/h1/items").get()).size).toBe(0);
    expect((await db.collection("invites").get()).size).toBe(0);
    expect(files.has("households/h1/items/i1/f1")).toBe(false);
    expect(files.has("households/bob-home/items/i1/f1")).toBe(true);
    expect((await profile("bob")).activeHouseholdId).toBe("bob-home");
    const fresh = (await profile("alice")).activeHouseholdId;
    expect(await member(fresh, "alice")).toMatchObject({ role: "owner" });
    expect(users.get("alice")!.disabled).toBe(false);
  });
  test("handing the household over cancels the request", async () => {
    await request("alice", { type: "household", householdId: "h1" });
    await transfer(db, "alice", "h1", "bob");
    expect((await db.doc("households/h1").get()).get("deletionRequestedAt")).toBeUndefined();
    expect(await asAdmin("approve", { id: "household_h1" })).toEqual({ status: "cancelled" });
    expect(await exists("households/h1")).toBe(true);
  });
});

test("administrators get a mail at once and after 7 and 21 days, each once, also after a failure", async () => {
  await request("bob", { type: "account" });
  const send = deps.mail.send;
  deps.mail.send = async () => { throw new Error("down"); };
  await remindAdmins(db, deps, NOW);
  deps.mail.send = send;
  for (const d of [0, 0.1, 6.9, 7, 7.1, 20, 21, 22, 60]) await Promise.all([remindAdmins(db, deps, later(d)), remindAdmins(db, deps, later(d))]);
  expect(mails.map((m) => m.to)).toEqual(Array(3).fill("root@example.com"));
  expect(mails[0]!.text).toContain("https://app.example/admin/deletions");
  expect(JSON.stringify(mails)).not.toContain("bob");
  await cancel("bob", { type: "account" });
  await request("bob", { type: "account" });
  await remindAdmins(db, deps, NOW);
  expect(mails).toHaveLength(4);
});

describe("who is an administrator", () => {
  test("everyone else is refused and nothing is logged", async () => {
    expect(await code(asAdmin("overview", {}, "alice"))).toBe("permission-denied"); // a claim in the token only
    expect(await code(asAdmin("overview", {}, "root", { admin: false }))).toBe("permission-denied");
    expect(await code(asAdmin("overview", {}, "root", { firebase: { sign_in_provider: "password" } }))).toBe("permission-denied");
    expect(await code(runAdmin(db, deps, { data: { action: "overview" } }, NOW))).toBe("unauthenticated");
    users.get("root")!.admin = false; // taken away a moment ago
    expect(await code(asAdmin("approve", { id: "x" }))).toBe("permission-denied");
    expect((await db.collection("adminAudit").get()).size).toBe(0);
  });
  test("an unknown action or a bad input is refused", async () => {
    for (const data of [{ action: "constructor" }, { action: "nope" }, { action: "suspend" }, { action: "suspend", uid: "a/b" }, { action: "setSavings", on: "yes" }, { action: "allow", email: "x" }]) {
      expect(await code(runAdmin(db, deps, { auth: { uid: "root", token: token() }, data }, NOW)), JSON.stringify(data)).toBe("invalid-argument");
    }
  });
});

describe("actions", () => {
  test("no answer holds an item, location or household name", async () => {
    await request("alice", { type: "household", householdId: "h1" });
    const all = [await asAdmin("overview", {}), await asAdmin("users", { query: "" }), await asAdmin("user", { uid: "alice" }), await asAdmin("deletions", {}), await asAdmin("failures", {}), await asAdmin("audit", {})];
    expect(JSON.stringify(all)).not.toContain("Secret");
  });
  test("search and details", async () => {
    expect((await asAdmin("users", { query: " BOB@ " })).users.map((u) => u.uid)).toEqual(["bob"]);
    expect((await asAdmin("users", { query: "" })).users).toHaveLength(3);
    expect(await asAdmin("user", { uid: "bob" })).toMatchObject({ email: "bob@example.com", households: 2, items: 2, bytes: 200, suspended: false, deletionRequested: false });
    await park(db, "bob", "deletion");
    expect(await asAdmin("user", { uid: "bob" })).toMatchObject({ households: 2, items: 2 });
    expect(await code(asAdmin("user", { uid: "nobody" }))).toBe("not-found");
  });
  test("suspending closes the account and its access, releasing opens both; administrators are protected", async () => {
    await asAdmin("suspend", { uid: "bob" });
    expect(users.get("bob")!.disabled).toBe(true);
    expect(await member("h1", "bob")).toBeUndefined();
    expect(await asAdmin("user", { uid: "bob" })).toMatchObject({ suspended: true, disabled: true });
    await asAdmin("unsuspend", { uid: "bob" });
    expect(users.get("bob")!.disabled).toBe(false);
    expect(await member("h1", "bob")).toBeDefined();
    expect(await asAdmin("suspend", { uid: "root" })).toEqual({ status: "is_admin" });
    const log = await asAdmin("audit", {});
    expect(log.map((a) => [a.action, a.targetId, a.adminUid])).toContainEqual(["suspend", "bob", "root"]);
  });
  test("releasing someone whose deletion was approved does not open the account again", async () => {
    await request("bob", { type: "account" });
    deps.bucket.deleteFiles = async () => { throw new Error("x"); };
    await asAdmin("approve", { id: "account_bob" });
    await asAdmin("unsuspend", { uid: "bob" });
    expect(users.get("bob")!.disabled).toBe(true);
  });
  test("password reset and verification mails, in the person's language", async () => {
    await db.doc("users/bob").update({ locale: "he" });
    expect(await asAdmin("sendReset", { uid: "bob" })).toEqual({ status: "sent" });
    expect(mails[0]).toMatchObject({ to: "bob@example.com", subject: "איפוס הסיסמה ל-ShelvX" });
    expect(mails[0]!.text).toContain("https://auth.example/reset/bob@example.com");
    users.get("bob")!.password = false;
    expect(await asAdmin("sendReset", { uid: "bob" })).toEqual({ status: "no_password" });
    expect(await asAdmin("sendVerify", { uid: "bob" })).toEqual({ status: "verified" });
    users.get("bob")!.emailVerified = false;
    expect(await asAdmin("sendVerify", { uid: "bob" })).toEqual({ status: "sent" });
    deps.mail.send = async () => { throw new Error("down"); };
    expect(await asAdmin("sendVerify", { uid: "bob" })).toEqual({ status: "failed" });
  });
  test("the beta list", async () => {
    await asAdmin("allow", { email: " New@Example.com " });
    const entry = (await asAdmin("allowlist", {})).find((e) => e.email === "new@example.com")!;
    expect(entry.id).toBe(allowlistId("new@example.com"));
    await asAdmin("disallow", { id: entry.id });
    expect((await asAdmin("allowlist", {})).some((e) => e.id === entry.id)).toBe(false);
    expect(JSON.stringify(await asAdmin("audit", {}))).not.toContain("example.com"); // the log outlives the person's data
  });
  test("failed messages are listed and can be sent again", async () => {
    await db.doc("households/h1/items/i1").update({ warrantyExpiresOn: "2026-12-20" });
    const m = await db.collection("outbox").add({ householdId: "h1", uid: "alice", channel: "email", deviceId: null, items: [{ itemId: "i1", expiresOn: "2026-12-20" }], status: "failed", attempts: 3, code: "rate_limited", createdAt: Timestamp.fromDate(NOW), queuedAt: Timestamp.fromDate(later(-3)), claimedAt: null });
    expect((await asAdmin("failures", {})).messages).toEqual([{ id: m.id, uid: "alice", channel: "email", code: "rate_limited", createdAtMs: NOW.getTime() }]);
    expect(await asAdmin("retry", { id: m.id })).toEqual({ status: "sent" });
    expect(mails).toHaveLength(1);
    await asAdmin("retry", { id: m.id }); // already sent: not repeated
    expect(mails).toHaveLength(1);
    expect((await asAdmin("runAlerts", {})).lastRunAtMs).toBe(NOW.getTime());
    expect((await asAdmin("failures", {})).run).not.toBeNull();
  });
  test("overview and measured volume", async () => {
    expect(await asAdmin("overview", {})).toEqual({ users: 3, households: 3, savings: false, storage: null });
    files.set("households/h1/items/unreferenced/f9", 50);
    expect(await asAdmin("measure", {})).toEqual({ bytes: 350, files: 4, measuredAtMs: NOW.getTime() });
    expect((await asAdmin("overview", {})).storage).toMatchObject({ bytes: 350 });
  });
});

test("savings mode stops new people only", async () => {
  const invite = await create(db, "bob", "bob-home", NOW);
  if (invite.status !== "created") throw new Error();
  await db.doc(`allowlist/${allowlistId("new@example.com")}`).set({ email: "new@example.com" });
  const fresh = { uid: "new", email: "new@example.com", emailVerified: true };
  await asAdmin("setSavings", { on: true });
  expect(await bootstrap(db, fresh, who)).toEqual({ status: "paused" });
  expect(await bootstrap(db, { ...fresh, email: "other@example.com" }, who)).toEqual({ status: "not_invited" });
  expect(await accept(db, fresh, invite.token, who, NOW)).toEqual({ status: "paused" });
  expect((await bootstrap(db, { uid: "bob", email: "bob@example.com", emailVerified: true }, who)).status).toBe("ready");
  expect((await accept(db, { uid: "alice", email: "alice@example.com", emailVerified: true }, invite.token, who, NOW)).status).toBe("joined");
  await asAdmin("setSavings", { on: false });
  expect((await bootstrap(db, fresh, who)).status).toBe("ready");
});

describe("error reports", () => {
  const report = (uid: string | null, over: object = {}, at = NOW) =>
    handleReportCall(db, { auth: uid ? { uid, token: {} } : undefined, data: { code: "TypeError", screen: "/items/:id", appVersion: "1", device: "Phone", ...over } }, at);
  test("are stored, listed and closed", async () => {
    expect(await report("bob", { note: "  It broke  " })).toEqual({ status: "received" });
    const [r] = (await asAdmin("failures", {})).reports;
    expect(r).toMatchObject({ uid: "bob", code: "TypeError", note: "It broke" });
    await asAdmin("resolve", { id: r!.id });
    expect((await asAdmin("failures", {})).reports).toEqual([]);
  });
  test("need an account and a valid shape", async () => {
    expect(await code(report(null))).toBe("unauthenticated");
    for (const bad of [{ code: "a b" }, { code: "x".repeat(81) }, { screen: "/items/Ab12" }, { note: "x".repeat(1001) }, { device: 5 }]) expect(await code(report("bob", bad)), JSON.stringify(bad)).toBe("invalid-argument");
  });
  test("are limited per person and day, and deleted after 90 days", async () => {
    for (let i = 0; i < MAX_REPORTS_PER_DAY; i++) await report("bob");
    expect(await report("bob")).toEqual({ status: "too_many" });
    expect(await report("alice")).toEqual({ status: "received" });
    expect(await report("bob", {}, later(1.01))).toEqual({ status: "received" });
    await purgeReports(db, later(90.5));
    expect((await db.collection("errorReports").get()).size).toBe(1);
  });
});
