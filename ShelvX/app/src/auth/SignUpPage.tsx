import { useRef, useState, type FormEvent } from "react";
import { createUserWithEmailAndPassword, sendEmailVerification, updateProfile } from "firebase/auth";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { auth } from "../firebase";
import { setPendingDisplayName } from "../session/bootstrapClient";
import { authErrorKey, errorCode } from "./authErrors";
import { GoogleButton } from "./GoogleButton";
import { usePendingInvite } from "../households/pendingInvite";

/** Account creation form. Sends a verification email; server setup runs once the account exists. */
export function SignUpPage() {
  const { t } = useTranslation();
  const invited = usePendingInvite() !== null;
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fieldsInvalid, setFieldsInvalid] = useState(false); // the last form submit failed
  const inFlight = useRef(false); // blocks a second submit while the first is running

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null); setFieldsInvalid(false);
    try {
      setPendingDisplayName(name.trim());
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await Promise.allSettled([updateProfile(cred.user, { displayName: name.trim() }), sendEmailVerification(cred.user)]);
    } catch (err) {
      setPendingDisplayName(null); // a failed sign-up must not name the next account
      setError(authErrorKey(errorCode(err)));
      setFieldsInvalid(true);
    } finally { inFlight.current = false; setBusy(false); }
  }

  const marks = fieldsInvalid && error ? { "aria-invalid": true as const, "aria-describedby": "su-error" } : {};
  return (
    <main className="card">
      <h1>{t("auth.signUp.title")}</h1>
      {invited
        ? <p role="status" className="panel">{t("sharing.invite.notice")}</p>
        : <p className="muted">{t("auth.signUp.note")}</p>}
      <form onSubmit={submit} className="stack">
        <div><label htmlFor="su-name">{t("auth.field.name")}</label>
          <input id="su-name" autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div><label htmlFor="su-email">{t("auth.field.email")}</label>
          <input id="su-email" type="email" autoComplete="email" required value={email} {...marks}
            onChange={(e) => { setEmail(e.target.value); setFieldsInvalid(false); }} /></div>
        <div><label htmlFor="su-pw">{t("auth.field.password")}</label>
          <input id="su-pw" type="password" autoComplete="new-password" required minLength={6} value={password} {...marks}
            onChange={(e) => { setPassword(e.target.value); setFieldsInvalid(false); }} /></div>
        {error && <p id="su-error" role="alert">{t(error)}</p>}
        <button type="submit" className="primary" disabled={busy}>{t("auth.signUp.submit")}</button>
      </form>
      <p className="muted">{t("auth.or")}</p>
      <GoogleButton onError={setError} />
      <p>{t("auth.signUp.haveAccount")} <Link to="/sign-in">{t("auth.signIn.title")}</Link></p>
    </main>
  );
}
