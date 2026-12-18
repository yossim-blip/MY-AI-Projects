import { useState } from "react";
import { Boxes, MapPin, Settings, ShieldCheck } from "lucide-react";
import { NavLink, Outlet } from "react-router-dom";
import { sendEmailVerification } from "firebase/auth";
import { useTranslation } from "react-i18next";
import { auth } from "../firebase";
import { HouseholdSwitcher } from "../households/HouseholdSwitcher";
import { useSession } from "../session/SessionProvider";
import { ScrollToTop } from "./ScrollToTop";
import { SyncStatus } from "./SyncStatus";
import styles from "./AppShell.module.css";

const NAV = [["items", Boxes], ["locations", MapPin], ["warranty", ShieldCheck], ["settings", Settings]] as const;

/** Signed-in layout: header with the household (a menu when there are several), one nav (bottom on phone, inline-start on wider screens). */
export function AppShell() {
  const { t } = useTranslation();
  const { session } = useSession();
  const [resent, setResent] = useState(false);
  if (session.status !== "ready") return null;

  async function resend() {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
    setResent(true);
  }

  return (
    <div className={styles.shell}>
      <ScrollToTop />
      <header className={styles.header}>
        <strong className={styles.brand}>{t("app.name")}</strong>
        <HouseholdSwitcher />
      </header>
      <nav className={styles.nav} aria-label={t("nav.label")}>
        {NAV.map(([k, Icon]) => (
          <NavLink key={k} to={`/${k}`} className={({ isActive }) => (isActive ? `${styles.link} ${styles.active}` : styles.link)}>
            <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
            <span>{t(`nav.${k}`)}</span>
          </NavLink>
        ))}
      </nav>
      <main className={styles.main}>
        {!session.emailVerified && (
          <div className={styles.banner}>
            <span>{resent ? t("shell.verify.sent") : t("shell.verify.banner")}</span>
            {!resent && <button type="button" onClick={() => void resend()}>{t("shell.verify.resend")}</button>}
          </div>
        )}
        <SyncStatus />
        <Outlet />
      </main>
    </div>
  );
}
