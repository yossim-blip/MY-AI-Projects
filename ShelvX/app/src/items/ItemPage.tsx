import { CategoryIcon } from "./CategoryIcon";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { warrantyStatus } from "@shelvx/shared";
import { restoreItem, trashItem } from "../inventory/inventoryApi";
import { useInventory, useWriteContext } from "../inventory/InventoryProvider";
import { ItemDocuments } from "../files/ItemDocuments";
import { ItemPhoto } from "../files/ItemPhoto";
import { formatDate } from "./format";

/** Item details (`/items/:id`) with edit and move-to-trash, a way back to the list, and a notice after saving. Shows why when the item is missing or trashed. */
export function ItemPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const nav = useNavigate();
  const state = useLocation().state as { created?: boolean; saved?: boolean } | null;
  const justCreated = state?.created === true;
  const ctx = useWriteContext();
  const { items, trash, tree, today, loaded } = useInventory();
  const item = items.find((i) => i.id === id);

  if (!loaded) return <p role="status">{t("app.loading")}</p>;
  if (!item) {
    if (trash.some((i) => i.id === id)) {
      return (
        <div className="empty stack">
          <p>{t("items.inTrash")}</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => restoreItem(ctx, id)}>{t("items.restore")}</button>
            <Link to="/trash" className="button">{t("items.openTrash")}</Link>
          </div>
        </div>
      );
    }
    // A just-saved item reaches the device cache a moment after navigation.
    if (justCreated) return <p role="status">{t("app.loading")}</p>;
    return (
      <div className="empty stack">
        <p>{t("items.notFound")}</p>
        <Link to="/items">{t("items.back")}</Link>
      </div>
    );
  }

  const status = warrantyStatus(item.warrantyExpiresOn, today);
  const none = <span className="muted">{t("items.detail.none")}</span>;
  const rows: [string, React.ReactNode][] = [
    ["location", tree.has(item.locationId)
      ? <Link to={`/locations/${item.locationId}`} dir="auto">{tree.pathOf(item.locationId).join(" › ")}</Link>
      : <span>{t("locations.unplaced")}</span>],
    ["quantity", item.quantity],
    ["category", t(`items.category.${item.category}`)],
    ["condition", t(`items.condition.${item.condition}`)],
    ["brand", item.brand ? <span dir="auto">{item.brand}</span> : none],
    ["model", item.model ? <span dir="auto">{item.model}</span> : none],
    ["tags", item.tags.length ? <span dir="auto">{item.tags.join(", ")}</span> : none],
    ["description", item.description ? <span dir="auto" style={{ whiteSpace: "pre-wrap" }}>{item.description}</span> : none],
    ["purchaseDate", item.purchaseDate ? formatDate(item.purchaseDate) : none],
    ["warranty", item.warrantyExpiresOn
      ? <span>{formatDate(item.warrantyExpiresOn)} <span className={`badge${status === "expired" ? " bad" : status === "expiring_soon" ? " warn" : ""}`}>{t(`items.warranty.${status}`)}</span></span>
      : none],
  ];
  return (
    <section className="stack">
      <p><Link to="/items">{t("items.back")}</Link></p>
      {state?.saved && <p role="status">{t("items.savedNotice")}</p>}
      <div className="title-row"><CategoryIcon category={item.category} size={22} /><h1 dir="auto">{item.name}</h1></div>
      {item.pending && <p><span className="badge warn">{t("items.pending")}</span></p>}
      <ItemPhoto item={item} />
      <div className="row">
        <Link to={`/items/${item.id}/edit`} className="button primary">{t("items.edit")}</Link>
        <button type="button" onClick={() => { trashItem(ctx, item.id); nav("/items", { state: { trashed: { id: item.id, name: item.name } } }); }}>
          {t("items.trash")}
        </button>
      </div>
      <dl style={{ marginBlockEnd: 0, display: "grid", gap: "var(--space-2)" }}>
        {rows.map(([k, v]) => (
          <div key={k}><dt className="muted">{t(`items.detail.${k}`)}</dt><dd style={{ margin: 0 }}>{v}</dd></div>
        ))}
      </dl>
      <ItemDocuments item={item} />
    </section>
  );
}
