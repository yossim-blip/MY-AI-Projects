import { useTranslation } from "react-i18next";
import { adminCall } from "./adminApi";
import { AskButton, Facts, Loading, Outcome, formatBytes, formatMoment, useAction, useLoaded } from "./parts";
import styles from "./admin.module.css";

/** Totals, file volume, savings mode and the activity log. */
export function SystemPage() {
  const { t } = useTranslation();
  const overview = useLoaded("overview");
  const audit = useLoaded("audit");
  const action = useAction();
  const d = overview.data;
  const then = (work: () => Promise<unknown>) => void action.run(async () => { await work(); await Promise.all([overview.reload(), audit.reload()]); return "admin.done"; });
  return (
    <div className="stack">
      <h2>{t("admin.nav.system")}</h2>
      <Outcome of={action} />
      <Loading of={overview} />
      {d && (
        <>
          <Facts rows={[
            [t("admin.system.users"), d.users], [t("admin.system.households"), d.households],
            [t("admin.system.storage"), d.storage
              ? t("admin.system.storageValue", { size: formatBytes(d.storage.bytes), files: d.storage.files, date: formatMoment(d.storage.measuredAtMs) }) : t("admin.system.noStorage")],
          ]} />
          <button type="button" disabled={action.busy} onClick={() => then(() => adminCall("measure", {}))}>{t("admin.system.measure")}</button>
          <h3>{t("admin.system.savings")}</h3>
          <p><span className={d.savings ? "badge warn" : "badge"}>{t(d.savings ? "admin.system.isOn" : "admin.system.isOff")}</span></p>
          <p className="muted">{t("admin.system.savingsHint")}</p>
          <AskButton label={t(d.savings ? "admin.system.savingsOff" : "admin.system.savingsOn")} ask={`${t(d.savings ? "admin.system.savingsOff" : "admin.system.savingsOn")}?`}
            disabled={action.busy} onYes={() => then(() => adminCall("setSavings", { on: !d.savings }))} />
        </>
      )}
      <h3>{t("admin.system.audit")}</h3>
      {audit.failed && <Loading of={audit} />}
      {audit.data?.length === 0 && <p>{t("admin.system.noAudit")}</p>}
      <ul className={styles.list} aria-label={t("admin.system.audit")}>
        {audit.data?.map((a) => (
          <li key={a.id}>{formatMoment(a.createdAtMs)} · {t(`admin.system.action.${a.action}`)} · <bdi>{a.targetId}</bdi> <span className="muted"><bdi>({a.adminUid})</bdi></span></li>
        ))}
      </ul>
    </div>
  );
}
