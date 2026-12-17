import { useTranslation } from "react-i18next";
import { adminCall } from "./adminApi";
import { Facts, Loading, Outcome, formatMoment, useAction, useLoaded } from "./parts";
import styles from "./admin.module.css";

/** Reports from the app, messages that were not sent, and the last run of the alerts. */
export function FailuresPage() {
  const { t } = useTranslation();
  const failures = useLoaded("failures");
  const action = useAction();
  const d = failures.data;
  const then = (work: () => Promise<string>) => void action.run(async () => { const message = await work(); await failures.reload(); return message; });
  return (
    <div className="stack">
      <h2>{t("admin.nav.failures")}</h2>
      <Outcome of={action} />
      <Loading of={failures} />
      {d && (
        <>
          <h3>{t("admin.failures.lastRun")}</h3>
          <p>{d.run ? t("admin.failures.ranAt", { date: formatMoment(d.run.lastRunAtMs), sent: d.run.sent, failed: d.run.failed }) : t("admin.failures.noRun")}</p>
          <p className="muted">{t("admin.failures.runHint")}</p>
          <button type="button" disabled={action.busy} onClick={() => then(async () => { await adminCall("runAlerts", {}); return "admin.done"; })}>{t("admin.failures.run")}</button>

          <h3>{t("admin.failures.messages")}</h3>
          {d.messages.length === 0 && <p>{t("admin.failures.noMessages")}</p>}
          <ul className={styles.list} aria-label={t("admin.failures.messages")}>
            {d.messages.map((m) => (
              <li key={m.id} className="panel">
                <p>{t(`admin.failures.${m.channel}`)} · {formatMoment(m.createdAtMs)}</p>
                <p>{m.code === "interrupted" ? t("admin.failures.interrupted") : <bdi>{m.code}</bdi>}</p>
                <Facts rows={[[t("admin.failures.user"), m.uid]]} />
                <button type="button" disabled={action.busy} onClick={() => then(async () => `admin.failures.${(await adminCall("retry", { id: m.id })).status}`)}>{t("admin.failures.retry")}</button>
              </li>
            ))}
          </ul>

          <h3>{t("admin.failures.reports")}</h3>
          {d.reports.length === 0 && <p>{t("admin.failures.noReports")}</p>}
          <ul className={styles.list} aria-label={t("admin.failures.reports")}>
            {d.reports.map((r) => (
              <li key={r.id} className="panel">
                <p><bdi>{r.code}</bdi> · <bdi>{r.screen}</bdi> · <bdi>{r.appVersion}</bdi> · {formatMoment(r.createdAtMs)}</p>
                {r.note && <p dir="auto">{r.note}</p>}
                <p className="muted" dir="ltr">{r.device}</p>
                <Facts rows={[[t("admin.failures.user"), r.uid]]} />
                <button type="button" disabled={action.busy} onClick={() => then(async () => { await adminCall("resolve", { id: r.id }); return "admin.done"; })}>{t("admin.failures.resolve")}</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
