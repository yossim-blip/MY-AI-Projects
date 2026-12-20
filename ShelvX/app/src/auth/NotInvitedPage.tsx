import { useTranslation } from "react-i18next";
import { useSession } from "../session/SessionProvider";

/** Shown to signed-in users whose email is not on the beta allowlist. */
export function NotInvitedPage() {
  const { t } = useTranslation();
  const { session, signOut } = useSession();
  const email = session.status === "not_invited" ? session.email : "";
  return (
    <main className="card">
      <h1>{t("auth.notInvited.title")}</h1>
      <p dir="auto">{t("auth.notInvited.body", { email })}</p>
      <button type="button" onClick={() => void signOut()}>{t("auth.signOut")}</button>
    </main>
  );
}
