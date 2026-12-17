import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";
import { addDays } from "@shelvx/shared";
import { purgeAlerts, queueAlerts, runAlerts, type AlertDeps } from "./alerts/run";
import { deliverAlerts } from "./alerts/deliver";
import { fcmSender, unconfiguredMail } from "./alerts/senders";

let db: Firestore;
const NOW = new Date("2026-12-17T07:10:00Z"); // 09:10 in Jerusalem
const TODAY = "2026-12-17";
const at = (day: number, hourUtc = 7) => new Date(Date.parse(`${addDays(TODAY, day)}T00:10:00Z`) + hourUtc * 3_600_000);

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("run through `npm run test:functions`");
  if (getApps().length === 0) initializeApp({ projectId: "demo-shelvx" });
  db = getFirestore();
});

const mails: { to: string; subject: string; text: string }[] = [];
const pushes: { token: string; title: string; body: string; url: string }[] = [];
let verified: Record<string, string>;
let disabled: Set<string>;
let validAfter: number;
let deps: AlertDeps;
beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-shelvx/databases/(default)/documents`, { method: "DELETE" });
  mails.length = 0; pushes.length = 0;
  disabled = new Set(); validAfter = 0;
  verified = { alice: "alice@example.com", bob: "bob@example.com" };
  deps = {
    appUrl: "https://app.example",
    mail: { send: async (m) => { mails.push(m); } },
    push: { send: async (token, m) => { pushes.push({ token, ...m }); return "sent"; } },
    accounts: async (uids) => new Map(uids.filter((u) => !disabled.has(u)).map((u) => [u, { email: verified[u] ?? null, validAfter }])),
  };
  await home("h1", "Asia/Jerusalem", ["alice"]);
  await user("alice", {});
});
async function home(id: string, timeZone: string, members: string[]) {
  await db.doc(`households/${id}`).set({ name: `Home ${id}`, ownerUid: members[0], timeZone, createdAt: Timestamp.now(), country: null, plan: "free" });
  for (const uid of members) await db.doc(`households/${id}/members/${uid}`).set({ uid, role: uid === members[0] ? "owner" : "member", displayName: uid, joinedAt: Timestamp.now() });
}
const user = (uid: string, over: object) => db.doc(`users/${uid}`).set({ displayName: uid, locale: "en", activeHouseholdId: "h1", pushEnabled: false, emailEnabled: true, ...over });
const device = (uid: string, id: string, fcmToken: string) => db.doc(`users/${uid}/devices/${id}`).set({ fcmToken, lastSeenAt: Timestamp.now() });
const item = (id: string, warrantyExpiresOn: string | null, over: object = {}, hid = "h1") =>
  db.doc(`households/${hid}/items/${id}`).set({ name: `Item ${id}`, warrantyExpiresOn, deletedAt: null, ...over });
const outbox = async () => (await db.collection("outbox").get()).docs.map((d) => d.data());

describe("when", () => {
  test("each threshold is sent once, on its own day, over 40 days of runs", async () => {
    await item("i1", addDays(TODAY, 35));
    const days: number[] = [];
    for (let d = 0; d <= 40; d++) {
      for (const h of [1, 7, 8, 9, 15]) {
        const before = mails.length;
        await runAlerts(db, deps, at(d, h));
        if (mails.length > before) days.push(d);
      }
    }
    expect(days).toEqual([5, 21, 28]); // 30, 14 and 7 days before
    expect(mails).toHaveLength(3);
  }, 120_000);
  test("nothing outside the morning of the household", async () => {
    await item("i1", addDays(TODAY, 5));
    for (const h of [0, 6, 10, 20]) await runAlerts(db, deps, at(0, h));
    expect(mails).toEqual([]);
  });
  test("today is the household's day: an item that ended yesterday there gets nothing", async () => {
    await home("far", "Pacific/Kiritimati", ["alice"]); // UTC+14: 09:10 on the 18th is 19:10Z on the 17th
    await item("ended", "2026-12-17", {}, "far");
    await item("last", "2026-12-18", {}, "far");
    await runAlerts(db, deps, at(0, 19));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain("Item last");
    expect(mails[0]!.text).not.toContain("Item ended");
  });
  test("several passed thresholds give one alert, and the next threshold still comes", async () => {
    await item("i1", addDays(TODAY, 10));
    await runAlerts(db, deps, NOW);
    expect(mails).toHaveLength(1);
    await runAlerts(db, deps, at(1)); await runAlerts(db, deps, at(2));
    expect(mails).toHaveLength(1);
    await runAlerts(db, deps, at(3));
    expect(mails).toHaveLength(2);
  });
  test("a changed date starts again; a trashed item, or one with no date, is silent", async () => {
    await item("i1", addDays(TODAY, 5));
    await item("i2", addDays(TODAY, 5), { deletedAt: Timestamp.now() });
    await item("i3", null);
    await runAlerts(db, deps, NOW);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).not.toContain("Item i2");
    await item("i1", addDays(TODAY, 6));
    await runAlerts(db, deps, at(0, 8));
    expect(mails).toHaveLength(2);
  });
  test("an old time zone name still gets its alerts", async () => {
    await home("india", "Asia/Calcutta", ["alice"]);
    await item("i1", addDays(TODAY, 5), {}, "india");
    await runAlerts(db, deps, at(0, 4)); // 09:40
    expect(mails).toHaveLength(1);
  });
});

describe("who and what", () => {
  test("every member by their own channels and language; one message for several items", async () => {
    await home("h1", "Asia/Jerusalem", ["alice", "bob", "carol"]);
    await user("bob", { locale: "he", pushEnabled: true });
    await user("carol", { emailEnabled: false }); // no channel at all
    await device("bob", "d1", "tok1"); await device("bob", "d2", "tok2");
    await item("i1", addDays(TODAY, 7)); await item("i2", addDays(TODAY, 14));
    await runAlerts(db, deps, NOW);
    expect(mails.map((m) => m.to).sort()).toEqual(["alice@example.com", "bob@example.com"]);
    const en = mails.find((m) => m.to.startsWith("alice"))!;
    expect(en.subject).toBe("2 warranties end soon");
    expect(en.text).toContain("\u2068Item i1\u2069: ends on Dec 24, 2026 (7 days left)");
    expect(en.text).toContain("Home h1");
    expect(en.text).toContain("https://app.example/warranty?home=h1");
    const he = mails.find((m) => m.to.startsWith("bob"))!;
    expect(he.subject).toBe("ל-2 פריטים נגמרת האחריות בקרוב");
    expect(he.text).toContain("נותרו 7 ימים");
    expect(pushes.map((p) => p.token).sort()).toEqual(["tok1", "tok2"]);
    expect(pushes[0]).toMatchObject({ title: "ל-2 פריטים נגמרת האחריות בקרוב", url: "/warranty?home=h1", dir: "rtl", lang: "he" });
    expect(pushes[0]!.body).toContain("Home h1");
  });
  test("an unverified or disabled account gets no email", async () => {
    verified = {};
    await item("i1", addDays(TODAY, 5));
    await runAlerts(db, deps, NOW);
    expect(mails).toEqual([]);
    verified = { alice: "alice@example.com" }; // verified later the same morning: the alert was not used up
    await runAlerts(db, deps, at(0, 8));
    expect(mails).toHaveLength(1);
  });
  test("long lists are cut and names cannot break the message", async () => {
    for (let n = 1; n <= 12; n++) await item(`n${n}`, addDays(TODAY, 5), { name: `Line\nbreak\r\n${n}` });
    await runAlerts(db, deps, NOW);
    expect(mails[0]!.subject).toBe("12 warranties end soon");
    expect(mails[0]!.text.match(/Line break/g)).toHaveLength(10);
    expect(mails[0]!.text).toContain("and 2 more");
  });
  test("someone removed between queueing and delivery, or who just switched off, gets nothing", async () => {
    await home("h1", "Asia/Jerusalem", ["alice", "bob"]);
    await user("bob", {});
    await item("i1", addDays(TODAY, 5));
    await queueAlerts(db, deps, NOW);
    await db.doc("households/h1/members/bob").delete();
    await user("alice", { emailEnabled: false });
    expect(await deliverAlerts(db, deps, NOW)).toEqual({ sent: 0, failed: 0 });
    expect(mails).toEqual([]);
  });
});

describe("what changed since it was queued", () => {
  test("trashed, deleted and re-dated items are left out; with none left nothing is sent", async () => {
    for (const id of ["keep", "trashed", "gone", "moved"]) await item(id, addDays(TODAY, 5));
    await queueAlerts(db, deps, NOW);
    await item("trashed", addDays(TODAY, 5), { deletedAt: Timestamp.now() });
    await db.doc("households/h1/items/gone").delete();
    await item("moved", addDays(TODAY, 300));
    await deliverAlerts(db, deps, NOW);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toContain("Item keep");
    expect(mails[0]!.text).not.toMatch(/trashed|gone|moved/);

    await item("late", addDays(TODAY, 5));
    await queueAlerts(db, deps, NOW);
    await item("late", addDays(TODAY, 5), { deletedAt: Timestamp.now() });
    await deliverAlerts(db, deps, NOW);
    expect(mails).toHaveLength(1);
    expect((await outbox()).map((m) => m.status).sort()).toEqual(["sent", "skipped"]);
  });
  test("the outbox holds no item names", async () => {
    await item("i1", addDays(TODAY, 5), { name: "Secret thing" });
    await queueAlerts(db, deps, NOW);
    expect(JSON.stringify(await outbox())).not.toContain("Secret thing");
  });
});

describe("once, and failures", () => {
  test("when the result cannot be saved after sending, the message is not sent again", async () => {
    await item("i1", addDays(TODAY, 5));
    await queueAlerts(db, deps, NOW);
    const ref = (await db.collection("outbox").get()).docs[0]!.ref;
    const send = deps.mail.send;
    const broken = vi.spyOn(Object.getPrototypeOf(ref), "update");
    deps.mail = { send: async (m) => { await send(m); broken.mockRejectedValueOnce(new Error("unavailable")); } };
    await deliverAlerts(db, deps, NOW);
    broken.mockRestore();
    for (const h of [8, 9]) await deliverAlerts(db, deps, at(0, h));
    expect(mails).toHaveLength(1);
    expect((await ref.get()).data()).toMatchObject({ status: "failed", code: "interrupted" });
  });
  test("each device has its own message: one that failed is tried again without repeating the other", async () => {
    await user("alice", { pushEnabled: true, emailEnabled: false });
    await device("alice", "laptop", "ok"); await device("alice", "phone", "flaky");
    let down = true;
    deps.push = { send: async (token, m) => { if (token === "flaky" && down) throw new Error("busy"); pushes.push({ token, ...m }); return "sent"; } };
    await item("i1", addDays(TODAY, 5));
    await runAlerts(db, deps, NOW);
    expect(pushes.map((p) => p.token)).toEqual(["ok"]);
    down = false;
    await runAlerts(db, deps, at(0, 8));
    expect(pushes.map((p) => p.token)).toEqual(["ok", "flaky"]);
  });
  test("a disabled account gets no push; a device from before a password reset is forgotten", async () => {
    await user("alice", { pushEnabled: true, emailEnabled: false });
    await device("alice", "d1", "tok");
    await item("i1", addDays(TODAY, 5));
    await queueAlerts(db, deps, NOW);
    disabled.add("alice");
    await deliverAlerts(db, deps, NOW);
    expect(pushes).toEqual([]);
    disabled.clear(); validAfter = Date.now() + 60_000;
    await item("i2", addDays(TODAY, 5));
    await runAlerts(db, deps, NOW);
    expect(pushes).toEqual([]);
    expect((await db.collection("users/alice/devices").get()).size).toBe(0);
  });
  test("two runs at the same moment queue once and deliver once", async () => {
    await item("i1", addDays(TODAY, 5)); await item("i2", addDays(TODAY, 6));
    await Promise.all([runAlerts(db, deps, NOW), runAlerts(db, deps, NOW), runAlerts(db, deps, NOW)]);
    await runAlerts(db, deps, at(0, 8));
    expect(mails).toHaveLength(1);
  });
  test("a failed message is tried three times in later runs, then kept as failed", async () => {
    const send = vi.fn().mockRejectedValue(Object.assign(new Error("secret detail alice@example.com"), { code: "rate_limited" }));
    deps.mail = { send };
    await item("i1", addDays(TODAY, 5));
    for (const h of [7, 8, 9, 10, 11]) await runAlerts(db, deps, at(0, h));
    expect(send).toHaveBeenCalledTimes(3);
    const [m] = await outbox();
    expect(m).toMatchObject({ status: "failed", attempts: 3, code: "rate_limited" });
    expect(JSON.stringify(m)).not.toContain("secret detail");
  });
  test("a failure that passes is delivered by the next run", async () => {
    const ok = deps.mail;
    deps.mail = { send: async () => { throw new Error("down"); } };
    await item("i1", addDays(TODAY, 5));
    await runAlerts(db, deps, NOW);
    deps.mail = ok;
    await runAlerts(db, deps, at(0, 8));
    expect(mails).toHaveLength(1);
    expect((await outbox())[0]).toMatchObject({ status: "sent", attempts: 2 });
  });
  test("a delivery that was cut off in the middle is not repeated", async () => {
    await item("i1", addDays(TODAY, 5));
    await queueAlerts(db, deps, NOW);
    const ref = (await db.collection("outbox").get()).docs[0]!.ref;
    await ref.update({ status: "sending", claimedAt: Timestamp.fromDate(NOW), attempts: 1 });
    await deliverAlerts(db, deps, new Date(NOW.getTime() + 60_000)); // may still be running
    expect((await ref.get()).get("status")).toBe("sending");
    await deliverAlerts(db, deps, at(0, 8));
    expect((await ref.get()).data()).toMatchObject({ status: "failed", code: "interrupted" });
    expect(mails).toEqual([]);
  });
  test("a message that waited past the day is dropped as failed", async () => {
    await item("i1", addDays(TODAY, 5));
    await queueAlerts(db, deps, NOW);
    await deliverAlerts(db, deps, at(1));
    expect((await outbox())[0]).toMatchObject({ status: "failed", code: "too_late" });
  });
  test("a dead device is forgotten, the others still get the push", async () => {
    await user("alice", { pushEnabled: true, emailEnabled: false });
    await device("alice", "old", "dead"); await device("alice", "new", "live");
    deps.push = { send: async (token, m) => { if (token === "dead") return "gone"; pushes.push({ token, ...m }); return "sent"; } };
    await item("i1", addDays(TODAY, 5));
    await runAlerts(db, deps, NOW);
    expect(pushes.map((p) => p.token)).toEqual(["live"]);
    expect((await db.collection("users/alice/devices").get()).docs.map((d) => d.id)).toEqual(["new"]);
  });
  test("with no mail provider the failure is clear", async () => {
    deps.mail = unconfiguredMail;
    await item("i1", addDays(TODAY, 5));
    await runAlerts(db, deps, NOW);
    expect((await outbox())[0]).toMatchObject({ status: "pending", code: "not_configured" });
  });
  test("one broken household does not stop the others, and the run is recorded", async () => {
    await home("bad", "Asia/Jerusalem", ["alice"]);
    await db.doc("households/bad/members/bob").set({ uid: "bob", role: "member", displayName: "bob", joinedAt: Timestamp.now() });
    await user("bob", {});
    await item("broken", addDays(TODAY, 5), {}, "bad");
    const accounts = deps.accounts;
    deps.accounts = async (uids) => { if (uids.includes("bob")) throw new Error("auth is down"); return accounts(uids); };
    await item("i1", addDays(TODAY, 5));
    const r = await runAlerts(db, deps, NOW);
    expect(mails.some((m) => m.text.includes("Item i1"))).toBe(true);
    expect(r).toMatchObject({ sent: 1, errors: 1 });
    const run = (await db.doc("system/alerts").get()).data()!;
    expect(run.lastRunAt.toDate()).toEqual(NOW);
    expect(run.sent).toBe(r.sent);
  });
  test("records are purged: outbox after 30 days, reminders after 90", async () => {
    await item("i1", addDays(TODAY, 5));
    await runAlerts(db, deps, NOW);
    await purgeAlerts(db, at(29));
    expect((await db.collection("outbox").get()).size).toBe(1);
    await purgeAlerts(db, at(31));
    expect((await db.collection("outbox").get()).size).toBe(0);
    expect((await db.collectionGroup("reminders").get()).size).toBe(1);
    await purgeAlerts(db, at(91));
    expect((await db.collectionGroup("reminders").get()).size).toBe(0);
  });
});

test("the FCM sender sends data only and recognises a dead token", async () => {
  const send = vi.fn().mockResolvedValueOnce("id").mockRejectedValueOnce({ code: "messaging/registration-token-not-registered" }).mockRejectedValueOnce({ code: "messaging/internal-error" });
  const s = fcmSender({ send });
  const m = { title: "T", body: "B", url: "/warranty", lang: "en", dir: "ltr" };
  expect(await s.send("tok", m)).toBe("sent");
  expect(send).toHaveBeenCalledWith({ token: "tok", data: m, webpush: { headers: { Urgency: "normal", TTL: "43200" } } });
  expect(await s.send("tok", m)).toBe("gone");
  await expect(s.send("tok", m)).rejects.toMatchObject({ code: "messaging/internal-error" });
});
