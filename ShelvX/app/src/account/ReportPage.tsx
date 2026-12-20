import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { REPORT_NOTE_MAX } from "@shelvx/shared";
import { sendReport } from "./accountApi";

/** Lets a person describe a problem to the administrators. */
export function ReportPage() {
  const { t } = useTranslation();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if ((await sendReport("user", note.trim())).status === "received") setSent(true);
      else setError("report.tooMany");
    } catch { setError("report.error"); } finally { setBusy(false); }
  }
  return (
    <section className="stack">
      <h1>{t("report.title")}</h1>
      {sent ? <p role="status">{t("report.sent")}</p> : (
        <form onSubmit={(e) => void submit(e)} className="stack">
          <div>
            <label htmlFor="rp-note">{t("report.note")}</label>
            <textarea id="rp-note" dir="auto" maxLength={REPORT_NOTE_MAX} value={note} aria-describedby="rp-hint" onChange={(e) => setNote(e.target.value)} />
          </div>
          <p id="rp-hint" className="muted">{t("report.hint")}</p>
          {error && <p role="alert">{t(error)}</p>}
          <button type="submit" className="primary" disabled={busy || note.trim() === ""}>{t("report.send")}</button>
        </form>
      )}
    </section>
  );
}
