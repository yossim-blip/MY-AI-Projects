import { useTranslation } from "react-i18next";
import { useInventory } from "../inventory/InventoryProvider";

/** Minimal items list (replaced by the full page in Task 6). */
export function ItemsPage() {
  const { t } = useTranslation();
  const { items, loaded } = useInventory();
  return (
    <section>
      <h1>{t("nav.items")}</h1>
      {!loaded ? <p role="status">{t("app.loading")}</p> : (
        <ul aria-label={t("nav.items")}>{items.map((i) => <li key={i.id} dir="auto">{i.name}</li>)}</ul>
      )}
    </section>
  );
}
