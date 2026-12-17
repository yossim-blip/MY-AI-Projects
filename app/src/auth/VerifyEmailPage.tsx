import { useState } from "react";
import { sendEmailVerification } from "firebase/auth";
import { useTranslation } from "react-i18next";
import { auth } from "../firebase";
import { useSession } from "../session/SessionProvider";

/** Shown until the account's email is verified; verification gates the beta allowlist claim. */
export function VerifyEmailPage() {
  const { t } = useTranslation();
  const { session, retrySetup, signOut } = useSession();
  const email = session.status === "verify_email" ? session.email : "";
  const stillUnverified = session.status === "verify_email" && session.stillUnverified;
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);
  const [failed, setFailed] = useState(false);

  async function resend() {
    setFailed(false);
    try {
      if (auth.currentUser) await sendEmailVerification(auth.currentUser);
      setResent(true);
    } catch { setFailed(true); }
  }

  return (
    <main className="card stack">
      <h1>{t("auth.verify.title")}</h1>
      <p dir="auto">{t("auth.verify.body", { email })}</p>
      {stillUnverified && !resent && <p role="alert">{t("auth.verify.stillUnverified")}</p>}
      {resent && <p role="status">{t("shell.verify.sent")}</p>}
      {failed && <p role="alert">{t("auth.error.generic")}</p>}
      <div className="row">
        <button type="button" className="primary" disabled={busy}
          onClick={async () => { setBusy(true); try { await retrySetup(); } finally { setBusy(false); } }}>
          {t("auth.verify.continue")}
        </button>
        <button type="button" onClick={() => void resend()}>{t("shell.verify.resend")}</button>
        <button type="button" onClick={() => void signOut()}>{t("auth.signOut")}</button>
      </div>
    </main>
  );
}
