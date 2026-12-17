import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate } from "react-router-dom";
import type { DeletionType } from "@shelvx/shared";
import { authErrorKey, errorCode } from "../auth/authErrors";
import { restartAndWipe } from "../inventory/bootWipe";
import { useSession } from "../session/SessionProvider";
import { useOnline } from "../shell/useOnline";
import { hasPassword, reauthenticate, requestDeletion } from "./accountApi";

/** Explains what a deletion removes, asks the person to sign in again and sends the request. */
export function DeletePage({ type }: { type: DeletionType }) {
  const { t } = useTranslation();
  const { session } = useSession();
  const online = useOnline();
  const nav = useNavigate();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (session.status !== "ready") return null;
  if (type === "household" && session.household.ownerUid !== session.uid) return <Navigate to="/household" replace />;
  const householdId = session.profile.activeHouseholdId;
  const withPassword = hasPassword();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      try { await reauthenticate(withPassword ? password : null); }
      catch (err) { setError(authErrorKey(errorCode(err))); return; }
      const { status } = await requestDeletion(type === "account" ? { type } : { type, householdId });
      if (status === "must_transfer") setError("account.mustTransfer");
      else if (status === "reauth") setError("account.error");
      else if (type === "account") restartAndWipe(); // the next start shows the waiting page
      else nav("/household", { replace: true });
    } catch (err) {
      setError(err instanceof Error && err.message === "pending writes" ? "sharing.page.unsynced" : "account.error");
    } finally { setBusy(false); }
  }

  return (
    <section className="stack" style={{ overflowWrap: "anywhere" }}>
      <h1>{t(`account.${type}.title`)}</h1>
      <p>{t(`account.${type}.body`, { name: session.household.name })}</p>
      <p>{t(`account.${type}.after`)}</p>
      <form onSubmit={(e) => void submit(e)} className="stack">
        {withPassword && (
          <div>
            <label htmlFor="del-pw">{t("account.password")}</label>
            <input id="del-pw" type="password" autoComplete="current-password" required dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        )}
        {!online && <p role="status" className="badge warn">{t("account.offline")}</p>}
        {error && <p role="alert">{t(error)}</p>}
        {error === "account.mustTransfer" && <p><Link to="/household">{t("account.toHousehold")}</Link></p>}
        <div className="row">
          <button type="submit" className="primary" disabled={busy || !online}>{t(withPassword ? `account.${type}.submit` : "account.google")}</button>
          <Link className="button" to={type === "account" ? "/settings" : "/household"}>{t("account.cancel")}</Link>
        </div>
      </form>
    </section>
  );
}
