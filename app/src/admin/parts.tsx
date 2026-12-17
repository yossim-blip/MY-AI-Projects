/** Pieces shared by the administration screens. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AdminAction, AdminActions } from "@shelvx/shared";
import { getLocale } from "../i18n";
import { adminCall } from "./adminApi";
import styles from "./admin.module.css";

type Out<A extends AdminAction> = AdminActions[A]["out"];

/** Loads what a screen shows, once at the start and again on `reload`. The old rows stay until the new ones arrive. */
export function useLoaded<A extends AdminAction>(action: A, input: AdminActions[A]["in"] = {}) {
  const [data, setData] = useState<Out<A> | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0); // an older answer must not replace a newer one
  const args = useRef(input);
  const reload = useCallback(async () => {
    const turn = ++latest.current;
    setFailed(false);
    try { const d = await adminCall(action, args.current); if (turn === latest.current) setData(d); }
    catch { if (turn === latest.current) setFailed(true); }
  }, [action]);
  useEffect(() => { void reload(); return () => { latest.current++; }; }, [reload]);
  return { data, failed, reload };
}

/** Runs one action at a time and keeps its message: a text key for success, or the general failure. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  async function run(work: () => Promise<string | null>) {
    setBusy(true); setMessage(null); setFailed(false);
    try { setMessage(await work()); } catch { setFailed(true); } finally { setBusy(false); }
  }
  return { busy, message, failed, run };
}

/** The outcome of `useAction`, announced to screen readers. */
export function Outcome({ of }: { of: { message: string | null; failed: boolean } }) {
  const { t } = useTranslation();
  if (of.failed) return <p role="alert">{t("admin.error")}</p>;
  return of.message ? <p role="status">{t(of.message)}</p> : null;
}

/** "Loading", or a failure with a second try, until the data is there. */
export function Loading({ of }: { of: { data: unknown; failed: boolean; reload(): Promise<void> } }) {
  const { t } = useTranslation();
  if (of.failed) return <div><p role="alert">{t("admin.error")}</p><button type="button" onClick={() => void of.reload()}>{t("admin.retry")}</button></div>;
  return of.data === null ? <p role="status">{t("app.loading")}</p> : null;
}

/** A button that asks before it acts. */
export function AskButton({ label, name, ask, disabled, onYes }: { label: string; name?: string; ask: string; disabled: boolean; onYes(): void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" disabled={disabled} aria-label={name} onClick={() => setOpen(true)}>{label}</button>;
  return (
    <div role="group" aria-label={ask} className={`panel stack ${styles.ask}`}>
      <p>{ask}</p>
      <div className="row">
        <button type="button" autoFocus onClick={() => setOpen(false)}>{t("admin.no")}</button>
        <button type="button" className="primary" disabled={disabled} onClick={() => { setOpen(false); onYes(); }}>{t("admin.yes")}</button>
      </div>
    </div>
  );
}

/** Rows of a term and its value. Values are mostly addresses, ids and numbers, so each keeps its own direction. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className={styles.facts}>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd dir="auto">{v}</dd></div>)}</dl>;
}

/** A moment in the current language. */
export const formatMoment = (ms: number) => new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium", timeStyle: "short" }).format(ms);
/** A day in the current language. */
export const formatDay = (ms: number) => new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium" }).format(ms);
/** A file volume in MB, or GB from 1,000 MB. */
export function formatBytes(bytes: number): string {
  const [value, unit] = bytes >= 1e9 ? [bytes / 1e9, "gigabyte"] : [bytes / 1e6, "megabyte"];
  return new Intl.NumberFormat(getLocale(), { style: "unit", unit, maximumFractionDigits: 1 }).format(value);
}
