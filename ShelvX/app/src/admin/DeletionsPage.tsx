import { useTranslation } from "react-i18next";
import { adminCall } from "./adminApi";
import { AskButton, Loading, Outcome, formatDay, useAction, useLoaded } from "./parts";
import styles from "./admin.module.css";

/** Every request must be handled within 30 days. */
const DUE_MS = 30 * 86_400_000;

/** Waiting deletion requests, the oldest first, with what each one would delete. */
export function DeletionsPage() {
  const { t } = useTranslation();
  const list = useLoaded("deletions");
  const action = useAction();
  const approve = (id: string) => void action.run(async () => {
    const { status } = await adminCall("approve", { id });
    await list.reload();
    return `admin.deletions.result.${status}`;
  });
  return (
    <div className="stack">
      <h2>{t("admin.nav.deletions")}</h2>
      <Outcome of={action} />
      <Loading of={list} />
      {list.data?.length === 0 && <p>{t("admin.deletions.empty")}</p>}
      <ul className={styles.list} aria-label={t("admin.nav.deletions")}>
        {list.data?.map((d) => (
          <li key={d.id} className="panel">
            <p><span className="badge">{t(`admin.deletions.${d.type}`)}</span> <bdi>{d.email ?? d.requestedBy}</bdi></p>
            <p>{t("admin.deletions.requested", { date: formatDay(d.requestedAtMs) })}</p>
            <p>{t("admin.deletions.due", { date: formatDay(d.requestedAtMs + DUE_MS) })}</p>
            <p>{t("admin.deletions.willDelete", { items: d.items, members: d.members })}</p>
            {d.status === "approved" ? (
              <>
                <p>{t("admin.deletions.working")}</p>
                {d.problem && <p className="muted">{t("admin.deletions.problem", { code: d.problem })}</p>}
                <button type="button" disabled={action.busy} onClick={() => approve(d.id)}>{t("admin.retry")}</button>
              </>
            ) : <AskButton label={t("admin.deletions.approve")} ask={t("admin.deletions.approveAsk")} disabled={action.busy} onYes={() => approve(d.id)} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
