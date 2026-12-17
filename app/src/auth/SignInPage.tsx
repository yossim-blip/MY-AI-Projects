import { useRef, useState, type FormEvent } from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { auth } from "../firebase";
import { authErrorKey, errorCode } from "./authErrors";
import { GoogleButton } from "./GoogleButton";
import { usePendingInvite } from "../households/pendingInvite";

/** Email/password and Google sign-in form. */
export function SignInPage() {
  const { t } = useTranslation();
  const invited = usePendingInvite() !== null;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fieldsInvalid, setFieldsInvalid] = useState(false); // the last form submit failed
  const inFlight = useRef(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null); setFieldsInvalid(false);
    try { await signInWithEmailAndPassword(auth, email.trim(), password); }
    catch (err) { setError(authErrorKey(errorCode(err))); setFieldsInvalid(true); }
    finally { inFlight.current = false; setBusy(false); }
  }

  const marks = fieldsInvalid && error ? { "aria-invalid": true as const, "aria-describedby": "si-error" } : {};
  return (
    <main className="card">
      <h1>{t("auth.signIn.title")}</h1>
      {invited && <p role="status" className="panel">{t("sharing.invite.notice")}</p>}
      <form onSubmit={submit} className="stack">
        <div><label htmlFor="si-email">{t("auth.field.email")}</label>
          <input id="si-email" type="email" autoComplete="email" required value={email} {...marks}
            onChange={(e) => { setEmail(e.target.value); setFieldsInvalid(false); }} /></div>
        <div><label htmlFor="si-pw">{t("auth.field.password")}</label>
          <input id="si-pw" type="password" autoComplete="current-password" required value={password} {...marks}
            onChange={(e) => { setPassword(e.target.value); setFieldsInvalid(false); }} /></div>
        {error && <p id="si-error" role="alert">{t(error)}</p>}
        <button type="submit" className="primary" disabled={busy}>{t("auth.signIn.submit")}</button>
      </form>
      <p className="muted">{t("auth.or")}</p>
      <GoogleButton onError={setError} />
      <p><Link to="/reset-password">{t("auth.signIn.forgot")}</Link></p>
      <p>{t("auth.signIn.noAccount")} <Link to="/sign-up">{t("auth.signUp.title")}</Link></p>
    </main>
  );
}
