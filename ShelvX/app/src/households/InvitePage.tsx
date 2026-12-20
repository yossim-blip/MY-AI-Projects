import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { PreviewInviteResult } from "@shelvx/shared";
import { useSession } from "../session/SessionProvider";
import { acceptInvite, previewInvite, switchHousehold } from "./householdsApi";
import { clearInvite } from "./pendingInvite";

type View = { status: "loading" } | { status: "failed" } | { status: "paused" } | PreviewInviteResult;

/**
 * An invitation waiting on this device: who invites and to which household, then join or not now. Shown to a person
 * with a household and to a new one alike. For a new one, SessionGate continues the setup once the invitation is gone.
 */
export function InvitePage({ code }: { code: string }) {
  const { t } = useTranslation();
  const { session, retrySetup, signOut } = useSession();
  const nav = useNavigate();
  const [view, setView] = useState<View>({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<false | "failed" | "unsynced">(false);
  const email = "email" in session ? session.email : "";
  const inFlight = useRef(false);

  const load = useCallback(() => {
    let alive = true;
    setView({ status: "loading" });
    previewInvite(code).then((v) => { if (alive) setView(v); }, () => { if (alive) setView({ status: "failed" }); });
    return () => { alive = false; };
  }, [code]);
  useEffect(() => load(), [load]);

  /** Forgets the invitation and continues to the app. */
  async function finish() {
    nav("/items", { replace: true });
    clearInvite();
    if (session.status === "not_invited" || session.status === "paused") await retrySetup();
  }
  /** Runs one action at a time; a failure leaves the page as it was. */
  async function once(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setFailed(false);
    try { await action(); } catch { setFailed("failed"); } finally { inFlight.current = false; setBusy(false); }
  }
  const accept = () => once(async () => {
    const result = await acceptInvite(code);
    if (result.status === "joined" || result.status === "already_member") await finish();
    else if (result.status === "verify_email") await retrySetup();
    else setView({ status: result.status });
  });
  const open = (householdId: string) => once(async () => {
    if (session.status === "ready" && session.profile.activeHouseholdId !== householdId) await switchHousehold(session.uid, householdId);
    await finish();
  });

  /** The invitation stays, so the right person finds it after signing in. */
  const otherAccount = () => once(async () => { if (await signOut() === "has_pending") setFailed("unsynced"); });

  const notNow = <button type="button" disabled={busy} onClick={() => void finish()}>{t("sharing.invite.notNow")}</button>;
  return (
    <main className="card stack" style={{ overflowWrap: "anywhere" }}>
      <h1>{t("sharing.invite.title")}</h1>
      {view.status === "loading" && <p role="status">{t("app.loading")}</p>}
      {view.status === "failed" && (
        <>
          <p role="alert">{t("sharing.invite.failed")}</p>
          <div className="row"><button type="button" className="primary" onClick={load}>{t("sharing.invite.retry")}</button>{notNow}</div>
        </>
      )}
      {view.status === "paused" && (
        <>
          <p role="alert">{t("sharing.invite.paused")}</p>
          <div className="row"><button type="button" className="primary" onClick={load}>{t("sharing.invite.retry")}</button>{notNow}</div>
        </>
      )}
      {view.status === "valid" && (
        <>
          <p>
            {t(view.inviterName ? "sharing.invite.body" : "sharing.invite.bodyNoName",
              { inviter: view.inviterName, household: view.householdName })}
          </p>
          <div className="row"><button type="button" className="primary" disabled={busy} onClick={() => void accept()}>{t("sharing.invite.accept")}</button>{notNow}</div>
          <p className="muted">{t("sharing.invite.account", { email })}</p>
          <button type="button" disabled={busy} onClick={() => void otherAccount()}>{t("sharing.invite.otherAccount")}</button>
        </>
      )}
      {view.status === "already_member" && (
        <>
          <p>{t("sharing.invite.member", { household: view.householdName })}</p>
          <div className="row">
            <button type="button" className="primary" disabled={busy} onClick={() => void open(view.householdId)}>{t("sharing.invite.open", { household: view.householdName })}</button>
            {notNow}
          </div>
        </>
      )}
      {(view.status === "invalid" || view.status === "expired" || view.status === "used") && (
        <>
          <p role="alert">{t(`sharing.invite.${view.status}`)}</p>
          <button type="button" className="primary" disabled={busy} onClick={() => void finish()}>{t("sharing.invite.continue")}</button>
        </>
      )}
      {failed && <p role="alert">{t(`sharing.invite.${failed}`)}</p>}
    </main>
  );
}
