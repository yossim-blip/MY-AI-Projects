import { useTranslation } from "react-i18next";
import { restoreItem } from "../inventory/inventoryApi";
import { useInventory, useWriteContext } from "../inventory/InventoryProvider";

const DAY = 86_400_000;
const RETENTION_DAYS = 30;

/** Trashed items with the days left before the server deletes them for good (`/trash`). */
export function TrashPage() {
  const { t } = useTranslation();
  const ctx = useWriteContext();
  const { trash, loaded } = useInventory();
  if (!loaded) return <p role="status">{t("app.loading")}</p>;
  const now = Date.now();
  const rows = [...trash].sort((a, b) => b.deletedAt!.toMillis() - a.deletedAt!.toMillis());
  return (
    <section className="stack">
      <h1>{t("items.trashPage.title")}</h1>
      <p className="muted">{t("items.trashPage.info")}</p>
      {rows.length === 0 ? <div className="empty"><p>{t("items.trashPage.empty")}</p></div> : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--space-2)" }}>
          {rows.map((i) => (
            <li key={i.id} className="panel row" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <strong dir="auto">{i.name}</strong>
                <div className="muted">{t("items.trashPage.daysLeft", { n: Math.max(0, RETENTION_DAYS - Math.floor((now - i.deletedAt!.toMillis()) / DAY)) })}</div>
              </div>
              <button type="button" aria-label={t("items.restoreNamed", { name: i.name })} onClick={() => restoreItem(ctx, i.id)}>{t("items.restore")}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
