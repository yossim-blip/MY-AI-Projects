import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { cancelDeletion } from "../account/accountApi";
import { errorCode } from "../auth/authErrors";
import { useSession } from "../session/SessionProvider";
import { useOnline } from "../shell/useOnline";
import { leaveHousehold, removeMember, transferOwnership, watchMembers, type MemberRow } from "./householdsApi";
import { InvitesSection } from "./InvitesSection";
import styles from "./households.module.css";

type Action = "remove" | "transfer" | "leave";
interface Asking { action: Action; uid: string; name: string }
type Message = { key: string; name?: string };

/** Members of the open household. The owner invites, removes and hands over; any other member can leave. */
export function HouseholdPage() {
  const { t } = useTranslation();
  const { session } = useSession();
  const online = useOnline();
  const householdId = session.status === "ready" ? session.profile.activeHouseholdId : null;
  const [members, setMembers] = useState<MemberRow[] | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState(false);
  const [left, setLeft] = useState(false);
  const [done, setDone] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => (householdId ? watchMembers(householdId, setMembers, () => setError("sharing.page.error")) : undefined), [householdId]);
  if (session.status !== "ready" || !householdId) return null;
  const { uid, household } = session;
  const isOwner = household.ownerUid === uid;
  const blocked = !online || busy || left;

  function ask(next: Asking) { setAsking(next); setDone(null); setError(null); }

  async function confirm({ action, uid: target, name }: Asking) {
    if (!householdId) return;
    setBusy(true); setError(null);
    try {
      if (action === "remove") {
        await removeMember(householdId, target);
        setDone({ key: "removed", name });
      } else if (action === "transfer") {
        if ((await transferOwnership(householdId, target)).status === "transferred") setDone({ key: "transferred", name });
        else setError("sharing.page.changed");
      } else {
        if ((await leaveHousehold(householdId)).status === "left") setLeft(true); // the membership watcher wipes this device and restarts the app
        else setError("sharing.page.changed");
      }
    } catch (e) {
      if (e instanceof Error && e.message === "pending writes") setError("sharing.page.unsynced");
      else setError(errorCode(e) === "functions/permission-denied" ? "sharing.page.changed" : "sharing.page.error");
    } finally { setBusy(false); setAsking(null); }
  }

  async function keepHousehold() {
    if (!householdId) return;
    setBusy(true); setDone(null); setError(null);
    try {
      if ((await cancelDeletion({ type: "household", householdId })).status === "cancelled") setKept(true);
      else setError("sharing.page.deletionTooLate");
    } catch { setError("sharing.page.error"); } finally { setBusy(false); }
  }

  const confirmation = (a: Asking) => (
    <div role="group" aria-label={t(`sharing.page.${a.action}Confirm`, { name: a.name })} className={`stack ${styles.confirm}`}>
      <p>{t(`sharing.page.${a.action}Confirm`, { name: a.name })}</p>
      <div className="row">
        <button type="button" autoFocus disabled={busy} onClick={() => setAsking(null)}>{t("sharing.page.cancel")}</button>
        <button type="button" className="primary" disabled={blocked} onClick={() => void confirm(a)}>{t(`sharing.page.${a.action}`)}</button>
      </div>
    </div>
  );

  return (
    <section className="stack">
      <h1>{t("sharing.page.title")}</h1>
      <p><strong dir="auto">{household.name}</strong></p>
      {!online && <p role="status" className="badge warn">{t("sharing.page.offline")}</p>}
      {household.deletionRequestedAt && !kept && (
        <div className="panel stack">
          <p>{t("sharing.page.deletionWaiting")}</p>
          {isOwner && <button type="button" disabled={blocked} onClick={() => void keepHousehold()}>{t("sharing.page.deletionCancel")}</button>}
        </div>
      )}
      {kept && <p role="status">{t("sharing.page.deletionCancelled")}</p>}
      <h2>{t("sharing.page.members")}</h2>
      {members === null && !error && <p role="status">{t("app.loading")}</p>}
      <ul className={styles.list} aria-label={t("sharing.page.members")}>
        {members?.map((m) => {
          const open = asking?.action !== "leave" && asking?.uid === m.uid ? asking : null;
          return (
            <li key={m.uid} className={`panel ${styles.member}`}>
              <span>
                <bdi>{m.displayName}</bdi>{m.uid === uid && ` (${t("sharing.page.you")})`}{" "}
                <span className="badge">{t(`sharing.page.${m.uid === household.ownerUid ? "owner" : "member"}`)}</span>
              </span>
              {isOwner && m.uid !== uid && !open && (
                <span className="row">
                  <button type="button" disabled={blocked} aria-label={t("sharing.page.transferNamed", { name: m.displayName })}
                    onClick={() => ask({ action: "transfer", uid: m.uid, name: m.displayName })}>{t("sharing.page.transfer")}</button>
                  <button type="button" disabled={blocked} aria-label={t("sharing.page.removeNamed", { name: m.displayName })}
                    onClick={() => ask({ action: "remove", uid: m.uid, name: m.displayName })}>{t("sharing.page.remove")}</button>
                </span>
              )}
              {open && confirmation(open)}
            </li>
          );
        })}
      </ul>
      {done && <p role="status">{t(`sharing.page.done.${done.key}`, { name: done.name })}</p>}
      {left && <p role="status">{t("sharing.page.leaving")}</p>}
      {error && <p role="alert">{t(error)}</p>}
      {isOwner && <InvitesSection householdId={householdId} disabled={!online} />}
      {isOwner && (members?.length ?? 0) > 1 && <p className="muted">{t("sharing.page.leaveOwner")}</p>}
      {isOwner && !household.deletionRequestedAt && <p><Link to="/delete-household">{t("sharing.page.delete")}</Link></p>}
      {!isOwner && (asking?.action === "leave" ? <div className="panel">{confirmation(asking)}</div> : (
        <button type="button" disabled={blocked} onClick={() => ask({ action: "leave", uid, name: household.name })}>{t("sharing.page.leave")}</button>
      ))}
    </section>
  );
}
