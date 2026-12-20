/** Error reports from the app: short codes, and a note only when the person wrote one. */
import { Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { MAX_REPORTS_PER_DAY, REPORT_NOTE_MAX, screenOf, type ReportResult } from "@shelvx/shared";
import { requireUid, type CallRequest } from "./accounts";

const DAY_MS = 86_400_000;
const KEEP_DAYS = 90;

/** Reads an optional text field of at most `max` characters. */
function text(data: Record<string, unknown>, field: string, max: number): string {
  const v = data[field] ?? "";
  if (typeof v !== "string" || v.length > max) throw new HttpsError("invalid-argument", `Bad ${field}.`);
  return v.trim();
}

/** Validates and stores a report, up to a daily number per person. */
export async function handleReportCall(db: Firestore, r: CallRequest, now: Date): Promise<ReportResult> {
  const uid = requireUid(r);
  const data = (r.data ?? {}) as Record<string, unknown>;
  const screen = text(data, "screen", 60);
  if (screen !== screenOf(screen)) throw new HttpsError("invalid-argument", "Bad screen."); // would point at one item
  const code = text(data, "code", 80);
  if (!/^[\w./-]+$/.test(code)) throw new HttpsError("invalid-argument", "Bad code.");
  const report = {
    uid, screen, code, appVersion: text(data, "appVersion", 40), device: text(data, "device", 300),
    note: text(data, "note", REPORT_NOTE_MAX), status: "open", createdAt: Timestamp.fromDate(now),
  };
  const reports = db.collection("errorReports");
  return db.runTransaction<ReportResult>(async (tx) => {
    const today = await tx.get(reports.where("uid", "==", uid).where("createdAt", ">", Timestamp.fromMillis(now.getTime() - DAY_MS)).limit(MAX_REPORTS_PER_DAY));
    if (today.size >= MAX_REPORTS_PER_DAY) return { status: "too_many" };
    tx.create(reports.doc(), report);
    return { status: "received" };
  });
}

/** Deletes reports after 90 days. */
export async function purgeReports(db: Firestore, now: Date): Promise<void> {
  const old = await db.collection("errorReports").where("createdAt", "<", Timestamp.fromMillis(now.getTime() - KEEP_DAYS * DAY_MS)).limit(400).get();
  const batch = db.batch();
  old.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

/** Callable `reportError`: `ErrorReportInput -> ReportResult`. */
export const reportError = onCall({ region: "us-east1" }, (r) => handleReportCall(getFirestore(), r, new Date()));
