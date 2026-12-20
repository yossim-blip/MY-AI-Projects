/**
 * Administrator actions behind one callable. The caller is checked on the server for every call, changes are written to
 * `adminAudit` before they run, and no answer holds a name of an item, a location or a household.
 */
import { FieldValue, Timestamp, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { isLocale, normalizeEmail, type AdminAction, type AdminActions, type AdminUser, type AlertRun, type DeletionRow, type Locale } from "@shelvx/shared";
import { parkIn, parkedRef, restore } from "../access";
import { allowlistId, requireId, requireUid, type CallRequest } from "../accounts";
import { deliverAlerts } from "../alerts/deliver";
import { runAlerts, type AlertDeps } from "../alerts/run";
import { approve } from "../deletions";
import type { PurgeBucket } from "../purge";
import { readSavings, setSavings } from "../savings";

/** An Auth account, as the actions need it. */
export interface AuthAccount extends AdminUser { emailVerified: boolean; admin: boolean; hasPassword: boolean }
/** What the actions need from outside. */
export interface AdminDeps extends AlertDeps {
  /** Under the emulators any sign-in method is accepted; elsewhere an administrator must use Google. */
  emulated: boolean;
  auth: {
    get(uid: string): Promise<AuthAccount | null>;
    page(next?: string): Promise<{ users: AuthAccount[]; next: string | undefined }>;
    /** Closing an account also ends its sessions. */
    setDisabled(uid: string, disabled: boolean): Promise<void>;
    remove(uid: string): Promise<void>;
    link(kind: "reset" | "verify", email: string): Promise<string>;
  };
  bucket: PurgeBucket & { sizes(prefix: string): Promise<number[]> };
}

const MAX_ROWS = 100;
const MAX_USERS = 50;
/** A little under a day, so that the hourly job measures at the same hour every day. */
const MEASURE_AFTER_MS = 86_000_000;
const ms = (d: DocumentSnapshot, field: string) => (d.get(field) as Timestamp | undefined)?.toMillis() ?? 0;
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);

const MAIL: Record<"reset" | "verify", Record<Locale, { subject: string; text(url: string): string }>> = {
  reset: {
    en: { subject: "Reset your ShelvX password", text: (u) => `Open this link to choose a new password:\n\n${u}` },
    he: { subject: "איפוס הסיסמה ל-ShelvX", text: (u) => `לבחירת סיסמה חדשה יש לפתוח את הקישור:\n\n${u}` },
  },
  verify: {
    en: { subject: "Verify your email for ShelvX", text: (u) => `Open this link to verify your email address:\n\n${u}` },
    he: { subject: "אימות המייל ל-ShelvX", text: (u) => `לאימות כתובת המייל יש לפתוח את הקישור:\n\n${u}` },
  },
};

interface Ctx { db: Firestore; deps: AdminDeps; admin: string; now: Date }
type Input = Record<string, unknown>;
/** `target` validates the input and names what the action is about. Only actions that have one are logged. */
type Handlers = { [A in AdminAction]: { target?(i: Input): string; run(c: Ctx, i: Input): Promise<AdminActions[A]["out"]> } };

async function account(c: Ctx, i: Input): Promise<AuthAccount> {
  const found = await c.deps.auth.get(requireId(i, "uid"));
  if (!found) throw new HttpsError("not-found", "No such account.");
  return found;
}
async function sendLink(c: Ctx, user: AuthAccount, kind: "reset" | "verify"): Promise<{ status: "sent" | "failed" }> {
  const locale = (await c.db.doc(`users/${user.uid}`).get()).get("locale") as unknown;
  const mail = MAIL[kind][isLocale(locale) ? locale : "en"];
  try {
    await c.deps.mail.send({ to: user.email!, subject: mail.subject, text: mail.text(await c.deps.auth.link(kind, user.email!)) });
    return { status: "sent" };
  } catch { return { status: "failed" }; }
}
const liveItems = async (db: Firestore, hid: string) =>
  (await db.collection(`households/${hid}/items`).where("deletedAt", "==", null).count().get()).data().count;
const countAll = async (db: Firestore, path: string) => (await db.collection(path).count().get()).data().count;
/** Households a person belongs to, also while access is closed. */
async function householdsOf(db: Firestore, uid: string): Promise<string[]> {
  const [members, parked] = await Promise.all([db.collectionGroup("members").where("uid", "==", uid).get(), parkedRef(db, uid).get()]);
  const waiting = (parked.get("memberships") as { householdId: string }[] | undefined) ?? [];
  return [...new Set([...members.docs.map((d) => d.ref.parent.parent!.id), ...waiting.map((m) => m.householdId)])];
}
const alertRun = (d: DocumentSnapshot): AlertRun | null => (d.exists
  ? { lastRunAtMs: ms(d, "lastRunAt"), queued: d.get("queued"), errors: d.get("errors"), sent: d.get("sent"), failed: d.get("failed") } : null);

/** Measures the whole bucket, files that no item points to included, and stores the result. */
export async function measureStorage(db: Firestore, deps: Pick<AdminDeps, "bucket">, now: Date): Promise<AdminActions["measure"]["out"]> {
  const sizes = await deps.bucket.sizes("");
  const result = { bytes: sum(sizes), files: sizes.length };
  await db.doc("system/storage").set({ ...result, measuredAt: Timestamp.fromDate(now) });
  return { ...result, measuredAtMs: now.getTime() };
}
/** Measures once a day: listing files is a paid operation. */
export async function measureDaily(db: Firestore, deps: Pick<AdminDeps, "bucket">, now: Date): Promise<void> {
  if (now.getTime() - ms(await db.doc("system/storage").get(), "measuredAt") > MEASURE_AFTER_MS) await measureStorage(db, deps, now);
}

const byUid = { target: (i: Input) => requireId(i, "uid") };
const byId = { target: (i: Input) => requireId(i, "id") };
const newest = (a: { createdAtMs: number }, b: { createdAtMs: number }) => b.createdAtMs - a.createdAtMs;

const HANDLERS: Handlers = {
  overview: {
    async run({ db }) {
      const [users, households, savings, storage] = await Promise.all([countAll(db, "users"), countAll(db, "households"), readSavings(db), db.doc("system/storage").get()]);
      return { users, households, savings, storage: storage.exists ? { bytes: storage.get("bytes"), files: storage.get("files"), measuredAtMs: ms(storage, "measuredAt") } : null };
    },
  },
  users: {
    async run({ deps }, i) {
      if (typeof i.query !== "string" || i.query.length > 200) throw new HttpsError("invalid-argument", "Bad query.");
      const wanted = i.query.trim().toLowerCase();
      const found: AdminUser[] = [];
      let next: string | undefined;
      do { // Auth has no text search. One page holds 1,000 accounts.
        const page = await deps.auth.page(next);
        for (const u of page.users) {
          if (wanted !== "" && !u.email?.toLowerCase().includes(wanted) && u.uid !== i.query.trim()) continue;
          if (found.length === MAX_USERS) return { users: found, more: true };
          found.push({ uid: u.uid, email: u.email, disabled: u.disabled, createdAtMs: u.createdAtMs, lastSignInAtMs: u.lastSignInAtMs });
        }
        next = page.next;
      } while (next);
      return { users: found, more: false };
    },
  },
  user: {
    ...byUid,
    async run(c, i) {
      const { hasPassword: _, ...user } = await account(c, i);
      const [homes, parked] = await Promise.all([householdsOf(c.db, user.uid), parkedRef(c.db, user.uid).get()]);
      const [items, sizes] = await Promise.all([
        Promise.all(homes.map((h) => liveItems(c.db, h))), Promise.all(homes.map((h) => c.deps.bucket.sizes(`households/${h}/`))),
      ]);
      const reasons = (parked.get("reasons") as string[] | undefined) ?? [];
      return {
        ...user, households: homes.length, items: sum(items), bytes: sum(sizes.flat()),
        suspended: reasons.includes("suspended"), deletionRequested: reasons.includes("deletion"),
      };
    },
  },
  suspend: {
    ...byUid,
    async run(c, i) {
      const user = await account(c, i);
      if (user.admin) return { status: "is_admin" };
      await c.db.runTransaction((tx) => parkIn(c.db, tx, user.uid, "suspended"));
      await c.deps.auth.setDisabled(user.uid, true);
      return { status: "done" };
    },
  },
  unsuspend: {
    ...byUid,
    async run(c, i) {
      const { uid } = await account(c, i);
      await restore(c.db, uid, "suspended");
      // An account whose deletion was approved stays closed until it is gone.
      const deletion = (await c.db.doc(`deletionRequests/account_${uid}`).get()).get("status");
      if (deletion !== "approved") await c.deps.auth.setDisabled(uid, false);
      return { status: "done" };
    },
  },
  sendReset: {
    ...byUid,
    async run(c, i) {
      const user = await account(c, i);
      return user.email && user.hasPassword ? sendLink(c, user, "reset") : { status: "no_password" };
    },
  },
  sendVerify: {
    ...byUid,
    async run(c, i) {
      const user = await account(c, i);
      return user.email && !user.emailVerified ? sendLink(c, user, "verify") : { status: "verified" };
    },
  },
  allowlist: {
    async run({ db }) {
      return (await db.collection("allowlist").get()).docs.map((d) => ({ id: d.id, email: d.get("email") as string, addedAtMs: ms(d, "addedAt") }))
        .sort((a, b) => b.addedAtMs - a.addedAtMs);
    },
  },
  allow: {
    target: (i) => { // the log keeps the hash: it outlives the person's data
      if (typeof i.email !== "string" || i.email.length > 254 || !/^\s*[^\s@/]+@[^\s@/]+\s*$/.test(i.email)) throw new HttpsError("invalid-argument", "Bad email.");
      return allowlistId(i.email);
    },
    async run({ db, admin }, i) {
      const email = normalizeEmail(i.email as string);
      await db.doc(`allowlist/${allowlistId(email)}`).set({ email, addedBy: admin, addedAt: FieldValue.serverTimestamp() });
      return { status: "done" };
    },
  },
  disallow: { ...byId, async run({ db }, i) { await db.doc(`allowlist/${requireId(i, "id")}`).delete(); return { status: "done" }; } },
  deletions: {
    async run({ db, deps }) {
      const open = (await db.collection("deletionRequests").where("status", "in", ["pending", "approved"]).limit(MAX_ROWS).get()).docs;
      const rows = await Promise.all(open.map(async (d): Promise<DeletionRow> => {
        const type = d.get("type") as DeletionRow["type"];
        const requestedBy = d.get("requestedBy") as string;
        // What will be deleted. For an account: the households it owns. Shared ones of other people stay.
        const homes = type === "household" ? [d.get("targetId") as string] : (await db.collection("households").where("ownerUid", "==", requestedBy).get()).docs.map((h) => h.id);
        const [members, items, user] = await Promise.all([
          Promise.all(homes.map((h) => countAll(db, `households/${h}/members`))), Promise.all(homes.map((h) => liveItems(db, h))), deps.auth.get(requestedBy),
        ]);
        return {
          id: d.id, type, status: d.get("status"), requestedBy, email: user?.email ?? null, requestedAtMs: ms(d, "requestedAt"),
          members: sum(members), items: sum(items), problem: d.get("problem"),
        };
      }));
      return rows.sort((a, b) => a.requestedAtMs - b.requestedAtMs);
    },
  },
  approve: { ...byId, run: ({ db, deps, admin, now }, i) => approve(db, deps, requireId(i, "id"), admin, now) },
  failures: {
    async run({ db }) {
      const [reports, messages, run] = await Promise.all([
        db.collection("errorReports").where("status", "==", "open").limit(MAX_ROWS).get(), db.collection("outbox").where("status", "==", "failed").limit(MAX_ROWS).get(), db.doc("system/alerts").get(),
      ]);
      return {
        reports: reports.docs.map((d) => ({
          id: d.id, uid: d.get("uid") as string, code: d.get("code") as string, screen: d.get("screen") as string, appVersion: d.get("appVersion") as string,
          device: d.get("device") as string, note: d.get("note") as string, createdAtMs: ms(d, "createdAt"),
        })).sort(newest),
        messages: messages.docs.map((d) => ({
          id: d.id, uid: d.get("uid") as string, channel: d.get("channel") as "email" | "push", code: d.get("code") as string, createdAtMs: ms(d, "createdAt"),
        })).sort(newest),
        run: alertRun(run),
      };
    },
  },
  resolve: { ...byId, async run({ db }, i) { await db.doc(`errorReports/${requireId(i, "id")}`).update({ status: "resolved" }); return { status: "done" }; } },
  retry: {
    ...byId,
    async run({ db, deps, now }, i) {
      const ref = db.doc(`outbox/${requireId(i, "id")}`);
      await db.runTransaction(async (tx) => {
        if ((await tx.get(ref)).get("status") === "failed") tx.update(ref, { status: "pending", attempts: 0, code: null, queuedAt: Timestamp.fromDate(now) });
      });
      await deliverAlerts(db, deps, now);
      const status = (await ref.get()).get("status");
      return { status: status === "sent" || status === "skipped" ? "sent" : "failed" };
    },
  },
  runAlerts: {
    target: () => "alerts",
    async run({ db, deps, now }) { await runAlerts(db, deps, now); return alertRun(await db.doc("system/alerts").get())!; },
  },
  setSavings: {
    target: (i) => { if (typeof i.on !== "boolean") throw new HttpsError("invalid-argument", "Bad on."); return i.on ? "on" : "off"; },
    async run({ db }, i) { await setSavings(db, i.on as boolean); return { status: "done" }; },
  },
  measure: { target: () => "storage", run: ({ db, deps, now }) => measureStorage(db, deps, now) },
  audit: {
    async run({ db }) {
      return (await db.collection("adminAudit").orderBy("createdAt", "desc").limit(MAX_ROWS).get()).docs
        .map((d) => ({ id: d.id, adminUid: d.get("adminUid") as string, action: d.get("action") as string, targetId: d.get("targetId") as string, createdAtMs: ms(d, "createdAt") }));
    },
  },
};

/** The caller's uid if they are an administrator right now: the account itself is read, not only the token. */
async function requireAdmin(deps: AdminDeps, r: CallRequest): Promise<string> {
  const uid = requireUid(r);
  const { admin, firebase } = r.auth!.token;
  const refused = () => new HttpsError("permission-denied", "Administrators only.");
  if (admin !== true || (!deps.emulated && firebase?.sign_in_provider !== "google.com")) throw refused();
  const user = await deps.auth.get(uid);
  if (!user?.admin || user.disabled) throw refused();
  return uid;
}

/** Checks the caller, logs the action when it has a target, and runs it. */
export async function runAdmin(db: Firestore, deps: AdminDeps, r: CallRequest, now: Date): Promise<unknown> {
  const admin = await requireAdmin(deps, r);
  const input = (r.data ?? {}) as Input;
  const name = input.action;
  if (typeof name !== "string" || !Object.hasOwn(HANDLERS, name)) throw new HttpsError("invalid-argument", "Unknown action.");
  const handler = HANDLERS[name as AdminAction];
  if (handler.target) await db.collection("adminAudit").add({ adminUid: admin, action: name, targetId: handler.target(input), createdAt: Timestamp.fromDate(now) });
  return handler.run({ db, deps, admin, now }, input);
}
