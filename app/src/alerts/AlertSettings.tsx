import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../session/SessionProvider";
import { persist, saveEmailEnabled } from "../settings/settingsApi";
import { useOnline } from "../shell/useOnline";
import { disablePush, enablePush, isPushOnHere, pushSupport } from "./pushClient";

/** Warranty alert switches: notifications on this device, and email. Explains what to do when a browser cannot notify. */
export function AlertSettings() {
  const { t } = useTranslation();
  const { session } = useSession();
  const ready = session.status === "ready" ? session : null;
  const online = useOnline();
  const uid = ready?.uid ?? "";
  const serverPush = ready?.profile.pushEnabled ?? false;
  const serverEmail = ready?.profile.emailEnabled ?? false;
  const [push, setPush] = useState(() => serverPush && isPushOnHere(uid));
  const [email, setEmail] = useState(serverEmail);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<"denied" | "dismissed" | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => setPush(serverPush && isPushOnHere(uid)), [serverPush, uid]);
  useEffect(() => setEmail(serverEmail), [serverEmail]);
  if (!ready) return null;

  const support = pushSupport();
  const note = refused ?? (support !== "ready" ? support : online ? null : "offline");

  async function onPush(next: boolean) {
    if (busy) return;
    setBusy(true); setError(false); setRefused(null);
    try {
      if (next) {
        const result = await enablePush(uid);
        if (result === "on") setPush(true); else setRefused(result);
      } else { await disablePush(uid); setPush(false); }
    } catch { setError(true); setPush(isPushOnHere(uid)); }
    setBusy(false);
  }
  async function onEmail(next: boolean) {
    setError(false); setEmail(next);
    const revert = () => { setEmail(!next); setError(true); };
    try { await persist(saveEmailEnabled(uid, next), revert); } catch { revert(); }
  }

  return (
    <section className="stack" aria-labelledby="al-title">
      <h2 id="al-title">{t("alerts.title")}</h2>
      <p className="muted">{t("alerts.body")}</p>
      <div className="consent">
        <input id="al-push" type="checkbox" role="switch" checked={push} aria-busy={busy} aria-describedby={note ? "al-note" : undefined}
          disabled={support !== "ready" || !online} onChange={(e) => void onPush(e.target.checked)} />
        <label htmlFor="al-push">{t("alerts.push")}</label>
      </div>
      {note && <p id="al-note" role={refused ? "status" : undefined} className="muted">{t(`alerts.${note}`)}</p>}
      <div className="consent">
        <input id="al-email" type="checkbox" role="switch" checked={email} onChange={(e) => void onEmail(e.target.checked)} />
        <label htmlFor="al-email">{t("alerts.email", { email: ready.email })}</label>
      </div>
      {error && <p role="alert">{t("alerts.error")}</p>}
    </section>
  );
}
