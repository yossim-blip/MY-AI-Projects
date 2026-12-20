import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CATEGORIES, filterItems, warrantyStatus, type Category, type ItemFilter, type WarrantyStatus } from "@shelvx/shared";
import { restoreItem } from "../inventory/inventoryApi";
import { useInventory, useWriteContext } from "../inventory/InventoryProvider";
import { CategoryIcon } from "./CategoryIcon";
import { ItemFilters } from "./ItemFilters";

const PAGE = 100;
const WARRANTY: readonly string[] = ["none", "active", "expiring_soon", "expired"];

/**
 * Items list with instant search and filters. Search and filters live in the URL query (`q`, `location`,
 * `category`, `warranty`), so Back restores them. Shows 100 rows at a time.
 */
export function ItemsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const loc = useLocation();
  const ctx = useWriteContext();
  const { items, tree, today, loaded } = useInventory();
  const [limit, setLimit] = useState(PAGE);

  const category = params.get("category");
  const warranty = params.get("warranty");
  const filter: ItemFilter = {
    text: params.get("q") ?? "", locationId: params.get("location"),
    category: (CATEGORIES as readonly string[]).includes(category ?? "") ? (category as Category) : null,
    warranty: WARRANTY.includes(warranty ?? "") ? (warranty as WarrantyStatus) : null,
  };
  const filtered = !!(filter.text || filter.locationId || filter.category || filter.warranty);
  const results = useMemo(() => filterItems(items, filter, tree, today),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `filter` is rebuilt from `params` each render
    [items, tree, today, params]);

  function set<K extends keyof ItemFilter>(key: K, value: ItemFilter[K]) {
    const next = new URLSearchParams(params);
    const name = key === "text" ? "q" : key === "locationId" ? "location" : key;
    if (value) next.set(name, String(value)); else next.delete(name);
    setParams(next, { replace: true });
    setLimit(PAGE);
  }
  const clear = () => { setParams({}, { replace: true }); setLimit(PAGE); };
  const trashed = (loc.state as { trashed?: { id: string; name: string } } | null)?.trashed;
  const addTo = filter.locationId && filter.locationId !== "unplaced" && tree.has(filter.locationId) ? `?location=${filter.locationId}` : "";

  if (!loaded) return <p role="status">{t("app.loading")}</p>;
  return (
    <section className="stack">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h1 style={{ margin: 0 }}>{t("nav.items")}</h1>
        <Link to={`/items/new${addTo}`} className="button primary">{t("items.add")}</Link>
      </div>
      {trashed && (
        <div role="status" className="panel row" style={{ alignItems: "center", justifyContent: "space-between" }}>
          <span dir="auto">{t("items.trashed", { name: trashed.name })}</span>
          <button type="button" onClick={() => { restoreItem(ctx, trashed.id); nav(`${loc.pathname}${loc.search}`, { replace: true, state: null }); }}>
            {t("items.undo")}
          </button>
        </div>
      )}
      {items.length === 0 ? (
        <div className="empty stack">
          <h2>{t("empty.items.title")}</h2>
          <p className="muted">{t("empty.items.body")}</p>
        </div>
      ) : (
        <>
          <div>
            <label htmlFor="items-search">{t("items.search")}</label>
            <input id="items-search" type="search" value={filter.text} dir="auto" autoComplete="off" onChange={(e) => set("text", e.target.value)} />
          </div>
          <ItemFilters filter={filter} onChange={set} />
          <p className="muted" aria-live="polite">{t("items.showing", { shown: Math.min(limit, results.length), total: results.length })}</p>
          {results.length === 0 ? (
            <div className="empty stack">
              <h2>{t("items.noResults")}</h2>
              <p className="muted">{t("items.noResultsBody")}</p>
              {filtered && <button type="button" onClick={clear}>{t("items.clearFilters")}</button>}
            </div>
          ) : (
            <ul aria-label={t("nav.items")} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--space-2)" }}>
              {results.slice(0, limit).map((i) => {
                const status = warrantyStatus(i.warrantyExpiresOn, today);
                return (
                  <li key={i.id}>
                    <Link to={`/items/${i.id}`} className="panel item-row">
                      <CategoryIcon category={i.category} />
                      <div className="item-row-body">
                        <strong dir="auto">{i.name}</strong>
                        <div className="muted"><bdi>{tree.has(i.locationId) ? tree.pathOf(i.locationId).join(" › ") : t("locations.unplaced")}</bdi></div>
                        <div className="row">
                          {i.quantity > 1 && <span className="badge">{t("items.qty", { n: i.quantity })}</span>}
                          {status !== "none" && <span className={`badge${status === "expired" ? " bad" : status === "expiring_soon" ? " warn" : ""}`}>{t(`items.warranty.${status}`)}</span>}
                          {i.pending && <span className="badge warn">{t("items.pending")}</span>}
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {results.length > limit && <button type="button" onClick={() => setLimit((n) => n + PAGE)}>{t("items.showMore")}</button>}
        </>
      )}
    </section>
  );
}
