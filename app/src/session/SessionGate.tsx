import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NotInvitedPage } from "../auth/NotInvitedPage";
import { VerifyEmailPage } from "../auth/VerifyEmailPage";
import { SetupErrorPage } from "../auth/SetupErrorPage";
import { useSession } from "./SessionProvider";

/** Shows `children` only for a ready session; otherwise the matching loading, sign-in or error screen. */
export function SessionGate({ children, signedOut }: { children: ReactNode; signedOut: ReactNode }) {
  const { t } = useTranslation();
  const { session } = useSession();
  switch (session.status) {
    case "loading": return <main role="status" className="center">{t("app.loading")}</main>;
    case "signed_out": return <>{signedOut}</>;
    case "not_invited": return <NotInvitedPage />;
    case "verify_email": return <VerifyEmailPage />;
    case "setup_error": return <SetupErrorPage />;
    case "ready": return <>{children}</>;
  }
}
