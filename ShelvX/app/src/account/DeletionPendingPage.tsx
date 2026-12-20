import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../session/SessionProvider";
import { cancelDeletion } from "./accountApi";

/** Shown to a person who asked to delete their account: until an administrator approves, they can cancel. */
export function DeletionPendingPage() {
  const { t } = useTranslation();
  const { session, retrySetup, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setBusy(true); setError(null);
    try {
      if ((await cancelDeletion({ type: "account" })).status === "cancelled") await retrySetup();
      else setError("account.pending.tooLate");
    } catch { setError("account.error"); } finally { setBusy(false); }
  }
  return (
    <main className="card stack" style={{ overflowWrap: "anywhere" }}>
      <h1>{t("account.pending.title")}</h1>
      <p>{t("account.pending.body", { email: "email" in session ? session.email : "" })}</p>
      {error && <p role="alert">{t(error)}</p>}
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={() => void cancel()}>{t("account.pending.cancel")}</button>
        <button type="button" disabled={busy} onClick={() => void signOut()}>{t("auth.signOut")}</button>
      </div>
    </main>
  );
}
