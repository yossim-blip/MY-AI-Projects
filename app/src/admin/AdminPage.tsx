import { Navigate, NavLink, Route, Routes } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BetaPage } from "./BetaPage";
import { DeletionsPage } from "./DeletionsPage";
import { FailuresPage } from "./FailuresPage";
import { SystemPage } from "./SystemPage";
import { UsersPage } from "./UsersPage";
import styles from "./admin.module.css";

const SECTIONS = ["users", "beta", "deletions", "failures", "system"] as const;

/** Administration screens. They show counts and account details, never anyone's items, locations or household names. */
export default function AdminPage() {
  const { t } = useTranslation();
  return (
    <section className={`stack ${styles.page}`}>
      <h1>{t("admin.title")}</h1>
      <nav className={styles.nav} aria-label={t("admin.nav.label")}>
        {SECTIONS.map((s) => <NavLink key={s} to={`/admin/${s}`}>{t(`admin.nav.${s}`)}</NavLink>)}
      </nav>
      <Routes>
        <Route path="users" element={<UsersPage />} />
        <Route path="beta" element={<BetaPage />} />
        <Route path="deletions" element={<DeletionsPage />} />
        <Route path="failures" element={<FailuresPage />} />
        <Route path="system" element={<SystemPage />} />
        <Route path="*" element={<Navigate to="/admin/users" replace />} />
      </Routes>
    </section>
  );
}
