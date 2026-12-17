/** Automatic error reports: the kind of error only, never its message, which may quote what the person typed. */
import { Component, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { reportCode } from "@shelvx/shared";
import { sendReport } from "./accountApi";

const MAX_PER_SESSION = 5;
/** A lost connection or a cancelled request is not a fault of the app. */
const EXPECTED = /(^|\/)(unavailable|network-request-failed|retry-limit-exceeded|deadline-exceeded|cancell?ed|AbortError)$/;
const seen = new Set<string>();

/** Reports an unexpected error, once per kind and at most five kinds in a session. Never throws. */
export function reportFailure(e: unknown): void {
  if (!e || !navigator.onLine) return;
  const code = reportCode(e);
  if (EXPECTED.test(code) || seen.has(code) || seen.size >= MAX_PER_SESSION) return;
  seen.add(code);
  void Promise.resolve(sendReport(code)).catch(() => {});
}
/** Forgets what was reported in this session (tests). */
export const resetReporter = () => seen.clear();

/** Reports errors that nothing handled. Returns the function that stops it. */
export function watchErrors(): () => void {
  const onError = (e: ErrorEvent) => reportFailure(e.error);
  const onRejection = (e: PromiseRejectionEvent) => reportFailure(e.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => { window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onRejection); };
}

function CrashPage() {
  const { t } = useTranslation();
  return (
    <main className="card stack">
      <h1>{t("crash.title")}</h1>
      <p>{t("crash.body")}</p>
      <button type="button" className="primary" onClick={() => window.location.replace("/")}>{t("crash.reload")}</button>
    </main>
  );
}

/** Shows a way out instead of an empty page when a screen crashes, and reports it. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { crashed: boolean }> {
  override state = { crashed: false };
  static getDerivedStateFromError() { return { crashed: true }; }
  override componentDidCatch(e: unknown) { reportFailure(e); }
  override render() { return this.state.crashed ? <CrashPage /> : this.props.children; }
}
