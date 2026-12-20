import { useTranslation } from "react-i18next";
import { useSession } from "../session/SessionProvider";

/** Shown to an invited person while savings mode keeps new people out. */
export function PausedPage() {
  const { t } = useTranslation();
  const { session, retrySetup, signOut } = useSession();
  return (
    <main className="card stack" style={{ overflowWrap: "anywhere" }}>
      <h1>{t("auth.paused.title")}</h1>
      <p>{t("auth.paused.body", { email: "email" in session ? session.email : "" })}</p>
      <div className="row">
        <button type="button" className="primary" onClick={() => void retrySetup()}>{t("auth.setupError.retry")}</button>
        <button type="button" onClick={() => void signOut()}>{t("auth.signOut")}</button>
      </div>
    </main>
  );
}
