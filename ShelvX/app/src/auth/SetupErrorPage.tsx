import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../session/SessionProvider";

/** Shown when account setup failed (for example a lost connection); offers a retry. */
export function SetupErrorPage() {
  const { t } = useTranslation();
  const { retrySetup, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <main className="card">
      <h1>{t("auth.setupError.title")}</h1>
      <p>{t("auth.setupError.body")}</p>
      <div className="row">
        <button type="button" className="primary" disabled={busy}
          onClick={async () => { setBusy(true); try { await retrySetup(); } finally { setBusy(false); } }}>
          {t("auth.setupError.retry")}
        </button>
        <button type="button" onClick={() => void signOut()}>{t("auth.signOut")}</button>
      </div>
    </main>
  );
}
