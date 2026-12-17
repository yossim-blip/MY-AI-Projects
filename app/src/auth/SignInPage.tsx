import { useRef, useState, type FormEvent } from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { auth } from "../firebase";
import { authErrorKey, errorCode } from "./authErrors";
import { GoogleButton } from "./GoogleButton";

/** Email/password and Google sign-in form. */
export function SignInPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { await signInWithEmailAndPassword(auth, email.trim(), password); }
    catch (err) { setError(authErrorKey(errorCode(err))); }
    finally { inFlight.current = false; setBusy(false); }
  }

  return (
    <main className="card">
      <h1>{t("auth.signIn.title")}</h1>
      <form onSubmit={submit} className="stack">
        <div><label htmlFor="si-email">{t("auth.field.email")}</label>
          <input id="si-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div><label htmlFor="si-pw">{t("auth.field.password")}</label>
          <input id="si-pw" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        {error && <p role="alert">{t(error)}</p>}
        <button type="submit" className="primary" disabled={busy}>{t("auth.signIn.submit")}</button>
      </form>
      <p className="muted">{t("auth.or")}</p>
      <GoogleButton onError={setError} />
      <p><Link to="/reset-password">{t("auth.signIn.forgot")}</Link></p>
      <p>{t("auth.signIn.noAccount")} <Link to="/sign-up">{t("auth.signUp.title")}</Link></p>
    </main>
  );
}
