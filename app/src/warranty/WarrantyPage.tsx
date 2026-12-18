import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { daysLeft, warrantyLists } from "@shelvx/shared";
import { useHouseholds } from "../households/HouseholdsProvider";
import { switchHousehold } from "../households/householdsApi";
import { useInventory, useWriteContext } from "../inventory/InventoryProvider";
import { CategoryIcon } from "../items/CategoryIcon";
import { formatDate } from "../items/format";

const PAGE = 100;

/**
 * Warranties that need attention: ending within 30 days (nearest first) and already ended (latest first).
 * Alerts link here with `?home=<household id>`; when another household is open, the page offers to open that one.
 */
export function WarrantyPage() {
  const { t } = useTranslation();
  const { items, tree, today, loaded } = useInventory();
  const [limit, setLimit] = useState(PAGE);
  const { uid, householdId } = useWriteContext();
  const [params] = useSearchParams();
  const about = useHouseholds().find((h) => h.id === params.get("home") && h.id !== householdId);
  const [failed, setFailed] = useState(false);
  const { soon, expired } = useMemo(() => warrantyLists(items, today), [items, today]);
  if (!loaded) return <p role="status">{t("app.loading")}</p>;

  const count = (key: "left" | "ago", n: number) => t(`warranty.${key}.${n === 1 ? "one" : n === 2 ? "two" : "many"}`, { n });
  const row = (i: (typeof soon)[number], ended: boolean) => {
    const days = daysLeft(i.warrantyExpiresOn!, today);
    const date = formatDate(i.warrantyExpiresOn!);
    return (
      <li key={i.id}>
        <Link to={`/items/${i.id}`} className="panel item-row">
          <CategoryIcon category={i.category} />
          <div className="item-row-body">
            <strong dir="auto">{i.name}</strong>
            <div className="muted"><bdi>{tree.has(i.locationId) ? tree.pathOf(i.locationId).join(" › ") : t("locations.unplaced")}</bdi></div>
            <div className="row">
              <span>{ended ? date : t("warranty.until", { date })}</span>
              <span className={`badge ${ended ? "bad" : "warn"}`}>{ended ? count("ago", -days) : days === 0 ? t("warranty.left.today") : count("left", days)}</span>
            </div>
          </div>
        </Link>
      </li>
    );
  };
  const list = (id: string, rows: typeof soon, ended: boolean) => (
    <>
      <h2 id={id}>{t(`warranty.${id === "wa-soon" ? "soon" : "expired"}`)}</h2>
      <ul aria-labelledby={id} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--space-2)" }}>
        {rows.slice(0, limit).map((i) => row(i, ended))}
      </ul>
    </>
  );

  return (
    <section className="stack">
      <h1>{t("nav.warranty")}</h1>
      {about && (
        <div className="panel stack">
          <p>{t("warranty.otherHome", { name: about.name })}</p>
          <button type="button" className="primary" onClick={() => { setFailed(false); switchHousehold(uid, about.id).catch(() => setFailed(true)); }}>{t("warranty.openHome")}</button>
          {failed && <p role="alert">{t("sharing.switcher.failed")}</p>}
        </div>
      )}
      {items.every((i) => i.warrantyExpiresOn === null) ? (
        <div className="empty stack">
          <h2>{t("empty.warranty.title")}</h2>
          <p className="muted">{t("empty.warranty.body")}</p>
        </div>
      ) : (
        <>
          {soon.length > 0 ? list("wa-soon", soon, false) : <p>{t("warranty.none")}</p>}
          {expired.length > 0 && list("wa-expired", expired, true)}
          {Math.max(soon.length, expired.length) > limit && <button type="button" onClick={() => setLimit((n) => n + PAGE)}>{t("warranty.showMore")}</button>}
        </>
      )}
      <p><Link to="/settings">{t("warranty.alerts")}</Link></p>
    </section>
  );
}
