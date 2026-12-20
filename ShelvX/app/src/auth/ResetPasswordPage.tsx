import { useState, type FormEvent } from "react";
import { sendPasswordResetEmail } from "firebase/auth";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { auth } from "../firebase";

/** Password reset. Always shows the same confirmation so account existence is not revealed. */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    try { await sendPasswordResetEmail(auth, email.trim()); } catch { /* same message either way */ }
    setSent(true);
  }

  return (
    <main className="card">
      <h1>{t("auth.reset.title")}</h1>
      {sent ? <p role="status">{t("auth.reset.sent")}</p> : (
        <form onSubmit={submit} className="stack">
          <div><label htmlFor="rp-email">{t("auth.field.email")}</label>
            <input id="rp-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <button type="submit" className="primary">{t("auth.reset.submit")}</button>
        </form>
      )}
      <p><Link to="/sign-in">{t("auth.reset.back")}</Link></p>
    </main>
  );
}
