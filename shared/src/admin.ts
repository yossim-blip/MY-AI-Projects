/** Administration: requests, results and limits of the `admin`, deletion and error report callables. */

/** An account or household deletion needs a sign-in from the last five minutes. */
export const RECENT_SIGN_IN_MS = 5 * 60_000;
/** Administrators are reminded of a waiting request after this many days (0: when it is made). */
export const REMINDER_DAYS = [0, 7, 21] as const;
/** Error reports one person can send in 24 hours. */
export const MAX_REPORTS_PER_DAY = 20;
/** Longest note a person can add to a report. */
export const REPORT_NOTE_MAX = 1000;

export type DeletionType = "account" | "household";
export type DeletionStatus = "pending" | "approved" | "cancelled" | "completed";
/** Input of `requestDeletion` and `cancelDeletion`. */
export interface DeletionInput { type: DeletionType; householdId?: string }
/** `must_transfer`: the person owns a household with other members. `reauth`: the last sign-in is too old. */
export type RequestDeletionResult = { status: "requested" | "must_transfer" | "reauth" };
/** `too_late`: the request was approved already, or there is none. */
export type CancelDeletionResult = { status: "cancelled" | "too_late" };

/** Input of `reportError`. Holds no text from the inventory unless the person writes it in `note`. */
export interface ErrorReportInput { code: string; screen: string; appVersion: string; device: string; note?: string }
export type ReportResult = { status: "received" | "too_many" };

/** A screen's route without ids, so a report never points at one item: `/items/abc/edit` becomes `/items/:id/edit`. */
export const screenOf = (path: string): string =>
  path.replace(/^\/(items|locations)\/(?!new$)[^/]+/, "/$1/:id").replace(/[^a-z/:-]/g, "").slice(0, 60);
/** A short machine code of an error. Its message is left out: it may quote what the person typed. */
export function reportCode(e: unknown): string {
  const { code, name } = (e ?? {}) as { code?: unknown; name?: unknown };
  const raw = typeof code === "string" && code ? code : typeof name === "string" && name ? name : "unknown";
  return raw.replace(/[^\w./-]/g, "").slice(0, 80) || "unknown";
}

export interface AdminUser { uid: string; email: string | null; disabled: boolean; createdAtMs: number; lastSignInAtMs: number | null }
export interface AdminUserDetail extends AdminUser {
  emailVerified: boolean; admin: boolean; suspended: boolean; deletionRequested: boolean;
  /** Households and live items over all of them, and the files they store. Names are never included. */
  households: number; items: number; bytes: number;
}
export interface AllowEntry { id: string; email: string; addedAtMs: number }
export interface DeletionRow {
  id: string; type: DeletionType; status: DeletionStatus; requestedBy: string; email: string | null; requestedAtMs: number; members: number; items: number; problem: string | null;
}
export interface ReportRow { id: string; uid: string; code: string; screen: string; appVersion: string; device: string; note: string; createdAtMs: number }
export interface FailedMessage { id: string; uid: string; channel: "email" | "push"; code: string; createdAtMs: number }
export interface AlertRun { lastRunAtMs: number; queued: number; errors: number; sent: number; failed: number }
export interface Failures { reports: ReportRow[]; messages: FailedMessage[]; run: AlertRun | null }
export interface Overview { users: number; households: number; savings: boolean; storage: { bytes: number; files: number; measuredAtMs: number } | null }
export interface AuditRow { id: string; adminUid: string; action: string; targetId: string; createdAtMs: number }

/** Every administrator action: its input and result. */
export interface AdminActions {
  overview: { in: object; out: Overview };
  users: { in: { query: string }; out: { users: AdminUser[]; more: boolean } };
  user: { in: { uid: string }; out: AdminUserDetail };
  suspend: { in: { uid: string }; out: { status: "done" | "is_admin" } };
  unsuspend: { in: { uid: string }; out: { status: "done" } };
  sendReset: { in: { uid: string }; out: { status: "sent" | "no_password" | "failed" } };
  sendVerify: { in: { uid: string }; out: { status: "sent" | "verified" | "failed" } };
  allowlist: { in: object; out: AllowEntry[] };
  allow: { in: { email: string }; out: { status: "done" } };
  disallow: { in: { id: string }; out: { status: "done" } };
  deletions: { in: object; out: DeletionRow[] };
  approve: { in: { id: string }; out: { status: "completed" | "approved" | "cancelled" | "own_account" } };
  failures: { in: object; out: Failures };
  resolve: { in: { id: string }; out: { status: "done" } };
  retry: { in: { id: string }; out: { status: "sent" | "failed" } };
  runAlerts: { in: object; out: AlertRun };
  setSavings: { in: { on: boolean }; out: { status: "done" } };
  measure: { in: object; out: { bytes: number; files: number; measuredAtMs: number } };
  audit: { in: object; out: AuditRow[] };
}
export type AdminAction = keyof AdminActions;
