import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { LocationTree } from "@shelvx/shared";
import { useInventory } from "../inventory/InventoryProvider";

const SEP = " › ";

/** Location ids in tree order (parents before children), each with its full path as label. */
function flatten(tree: LocationTree, exclude: Set<string>): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  const visit = (id: string) => {
    if (exclude.has(id)) return;
    out.push({ id, label: tree.pathOf(id).join(SEP) });
    tree.childrenOf(id).forEach(visit);
  };
  tree.roots.forEach(visit);
  return out;
}

/**
 * Select of locations with full paths. `exclude` hides that location and all its descendants (for moving).
 * `emptyLabel` is the option for "no location"; leave it out when a location is required.
 */
export function LocationPicker({ id, value, onChange, exclude, emptyLabel, describedBy, extra }: {
  id: string; value: string | null; onChange(id: string | null): void; exclude?: string; emptyLabel?: string; describedBy?: string;
  /** Fixed extra options shown before the locations, e.g. a filter for items with no location. */
  extra?: { id: string; label: string }[];
}) {
  const { t } = useTranslation();
  const { tree } = useInventory();
  const options = useMemo(
    () => flatten(tree, exclude ? new Set([exclude, ...tree.descendantsOf(exclude)]) : new Set()),
    [tree, exclude],
  );
  const unknown = value !== null && !tree.has(value);
  return (
    <select id={id} value={value ?? ""} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value || null)}>
      {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
      {extra?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      {unknown && !extra?.some((o) => o.id === value) && <option value={value}>{t("locations.unknown")}</option>}
      {options.map((o) => <option key={o.id} value={o.id} dir="auto">{o.label}</option>)}
    </select>
  );
}
