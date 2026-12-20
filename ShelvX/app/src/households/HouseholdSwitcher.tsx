import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useSession } from "../session/SessionProvider";
import { useOnline } from "../shell/useOnline";
import { useHouseholds } from "./HouseholdsProvider";
import { switchHousehold } from "./householdsApi";
import styles from "./households.module.css";

/** The open household's name in the header; a menu when the person belongs to several. Switching needs a network. */
export function HouseholdSwitcher() {
  const { t } = useTranslation();
  const { session } = useSession();
  const households = useHouseholds();
  const online = useOnline();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (session.status !== "ready") return null;
  const { uid, profile, household } = session;
  if (households.length < 2) return <span className={styles.name} dir="auto">{household.name}</span>;

  async function open(id: string) {
    setBusy(true); setFailed(false);
    nav("/items"); // the open page may belong to the previous household
    try { await switchHousehold(uid, id); } catch { setFailed(true); } finally { setBusy(false); }
  }
  return (
    <>
      <select className={styles.switcher} aria-label={t("sharing.switcher.label")} value={profile.activeHouseholdId} disabled={!online || busy}
        title={online ? undefined : t("sharing.page.offline")} onChange={(e) => void open(e.target.value)}>
        {households.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
      </select>
      {failed && <span role="alert">{t("sharing.switcher.failed")}</span>}
    </>
  );
}
