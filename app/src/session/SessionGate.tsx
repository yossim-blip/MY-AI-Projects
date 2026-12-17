import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { DeletionPendingPage } from "../account/DeletionPendingPage";
import { NotInvitedPage } from "../auth/NotInvitedPage";
import { PausedPage } from "../auth/PausedPage";
import { VerifyEmailPage } from "../auth/VerifyEmailPage";
import { SetupErrorPage } from "../auth/SetupErrorPage";
import { InvitePage } from "../households/InvitePage";
import { usePendingInvite } from "../households/pendingInvite";
import { useSession } from "./SessionProvider";

/**
 * Shows `children` only for a ready session; otherwise the matching loading, sign-in or error screen. An invitation
 * waiting on this device comes before everything a signed-in person would see.
 */
export function SessionGate({ children, signedOut }: { children: ReactNode; signedOut: ReactNode }) {
  const { t } = useTranslation();
  const { session, retrySetup } = useSession();
  const invite = usePendingInvite();
  // The invitation of a new person was handled, here or in another tab: continue with the normal setup.
  const handled = session.status === "invited" && invite === null;
  useEffect(() => { if (handled) void retrySetup(); }, [handled]); // eslint-disable-line react-hooks/exhaustive-deps
  if (invite !== null && ["ready", "invited", "not_invited", "paused"].includes(session.status)) return <InvitePage key={invite} code={invite} />;
  switch (session.status) {
    case "loading": case "invited": return <main role="status" className="center">{t("app.loading")}</main>;
    case "signed_out": return <>{signedOut}</>;
    case "not_invited": return <NotInvitedPage />;
    case "paused": return <PausedPage />;
    case "deletion_pending": return <DeletionPendingPage />;
    case "verify_email": return <VerifyEmailPage />;
    case "setup_error": return <SetupErrorPage />;
    case "ready": return <>{children}</>;
  }
}
