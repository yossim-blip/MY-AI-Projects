import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { deleteLocation } from "../inventory/inventoryApi";
import { useInventory, useWriteContext } from "../inventory/InventoryProvider";
import { useOnline } from "../shell/useOnline";
import { LocationForm, type LocationDraft } from "./LocationForm";
import styles from "./LocationsPage.module.css";

/** Nested links to every location; the current one is marked. Shown beside the content from 768px. */
function TreeList({ ids, current }: { ids: string[]; current: string | undefined }) {
  const { tree } = useInventory();
  return (
    <ul>
      {ids.map((id) => (
        <li key={id}>
          <Link to={`/locations/${id}`} aria-current={id === current ? "page" : undefined}><bdi>{tree.pathOf(id).at(-1)}</bdi></Link>
          {tree.childrenOf(id).length > 0 && <TreeList ids={tree.childrenOf(id)} current={current} />}
        </li>
      ))}
    </ul>
  );
}

/**
 * Locations (`/locations` and `/locations/:id`). The list shows one level at a time; a location page shows
 * its path, sub-locations and items, and lets the user add, rename, move or delete. Deleting needs a network.
 */
export function LocationsPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const online = useOnline();
  const { items, locations, tree, loaded } = useInventory();
  const { householdId } = useWriteContext();
  const [draft, setDraft] = useState<LocationDraft | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const countByLocation = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.locationId, (m.get(i.locationId) ?? 0) + 1);
    return m;
  }, [items]);
  const unplaced = useMemo(() => items.filter((i) => !tree.has(i.locationId)), [items, tree]);
  const nameOf = (lid: string) => tree.pathOf(lid).at(-1) ?? "";

  if (!loaded) return <p role="status">{t("app.loading")}</p>;
  const current = id ? locations.find((l) => l.id === id) : undefined;

  function close(): void { setDraft(null); }
  const startAdd = (parentId: string | null) => { setMessage(null); setDraft({ name: "", kind: "room", parentId }); };

  async function onDelete(lid: string) {
    setMessage(null);
    if ((countByLocation.get(lid) ?? 0) > 0 || tree.childrenOf(lid).length > 0) { setMessage("locations.notEmpty"); return; }
    setBusy(true);
    try {
      const status = await deleteLocation(householdId, lid);
      if (status === "not_empty") setMessage("locations.notEmptyHidden"); // this device saw it empty, so contents exist that it does not show
      else { const parent = tree.parentOf(lid); navigate(parent ? `/locations/${parent}` : "/locations"); }
    } catch { setMessage("locations.deleteFailed"); }
    finally { setBusy(false); }
  }

  const row = (lid: string) => (
    <li key={lid}>
      <Link to={`/locations/${lid}`}>
        <span dir="auto">{nameOf(lid)}</span>
        <span className="muted">{t("locations.itemsCount", { n: countByLocation.get(lid) ?? 0 })}</span>
      </Link>
    </li>
  );

  let content;
  if (id && !current) {
    content = (
      <div className="empty stack">
        <p>{t("locations.notFound")}</p>
        <Link to="/locations">{t("locations.back")}</Link>
      </div>
    );
  } else if (current) {
    const children = tree.childrenOf(current.id);
    const here = items.filter((i) => i.locationId === current.id);
    const crumbs: string[] = [];
    for (let p = tree.parentOf(current.id); p; p = tree.parentOf(p)) crumbs.unshift(p);
    content = (
      <>
        <nav className={styles.crumbs} aria-label={t("locations.breadcrumb")}>
          <ol>
            <li><Link to="/locations">{t("locations.all")}</Link></li>
            {crumbs.map((c) => <li key={c}><Link to={`/locations/${c}`} dir="auto">{nameOf(c)}</Link></li>)}
          </ol>
        </nav>
        <h1 dir="auto">{current.name}</h1>
        <p className="muted">{t(`locations.kind.${current.kind}`)}</p>
        <div className="row">
          <button type="button" className="primary" onClick={() => startAdd(current.id)}>{t("locations.addSub")}</button>
          <Link to={`/items/new?location=${current.id}`}>{t("locations.addItem")}</Link>
          <button type="button" onClick={() => { setMessage(null); setDraft({ id: current.id, name: current.name, kind: current.kind, parentId: tree.parentOf(current.id) }); }}>
            {t("locations.edit")}
          </button>
          <button type="button" disabled={!online || busy} aria-describedby={online ? undefined : "loc-delete-help"} onClick={() => void onDelete(current.id)}>
            {t("locations.delete")}
          </button>
        </div>
        {!online && <p id="loc-delete-help" className="muted">{t("locations.deleteOffline")}</p>}
        {message && <p role="alert">{t(message)}</p>}
        {draft && <LocationForm key={draft.id ?? "new"} draft={draft} onDone={close} onCancel={close} />}
        <h2>{t("locations.subLocations")}</h2>
        {children.length ? <ul className={styles.list} aria-label={t("locations.subLocations")}>{children.map(row)}</ul> : <p className="muted">{t("locations.noSub")}</p>}
        <h2>{t("locations.itemsHere")}</h2>
        {here.length ? (
          <ul className={styles.list} aria-label={t("locations.itemsHere")}>
            {here.map((i) => <li key={i.id}><Link to={`/items/${i.id}`} dir="auto">{i.name}</Link></li>)}
          </ul>
        ) : <p className="muted">{t("locations.noItems")}</p>}
      </>
    );
  } else {
    const empty = tree.roots.length === 0 && unplaced.length === 0;
    content = (
      <>
        <h1>{t("nav.locations")}</h1>
        {!empty && <button type="button" className="primary" onClick={() => startAdd(null)}>{t("locations.add")}</button>}
        {draft && <LocationForm key="new" draft={draft} onDone={close} onCancel={close} />}
        {empty ? (
          <div className="empty stack">
            <h2>{t("empty.locations.title")}</h2>
            <p className="muted">{t("empty.locations.body")}</p>
            {!draft && <button type="button" className="primary" onClick={() => startAdd(null)}>{t("locations.add")}</button>}
          </div>
        ) : (
          <ul className={styles.list} aria-label={t("nav.locations")}>
            {tree.roots.map(row)}
            {unplaced.length > 0 && (
              <li>
                <Link to="/items?location=unplaced">
                  <span>{t("locations.unplaced")}<small className="muted"> — {t("locations.unplacedHint")}</small></span>
                  <span className="muted">{t("locations.itemsCount", { n: unplaced.length })}</span>
                </Link>
              </li>
            )}
          </ul>
        )}
      </>
    );
  }

  return (
    <div className={styles.layout}>
      <aside className={styles.tree} aria-label={t("locations.treeLabel")}>
        {tree.roots.length > 0 && <TreeList ids={tree.roots} current={id} />}
      </aside>
      <section>{content}</section>
    </div>
  );
}
