import { useTranslation } from "react-i18next";
import { CATEGORIES, type Category, type ItemFilter, type WarrantyStatus } from "@shelvx/shared";
import { LocationPicker } from "../locations/LocationPicker";

const WARRANTY: WarrantyStatus[] = ["none", "active", "expiring_soon", "expired"];

/** Collapsible location, category and warranty filters. The summary shows how many are active. */
export function ItemFilters({ filter, onChange }: { filter: ItemFilter; onChange<K extends keyof ItemFilter>(key: K, value: ItemFilter[K]): void }) {
  const { t } = useTranslation();
  const active = [filter.locationId, filter.category, filter.warranty].filter((v) => v !== null).length;
  return (
    <details className="panel">
      <summary>{active > 0 ? t("items.filtersCount", { n: active }) : t("items.filters")}</summary>
      <div className="stack">
        <div>
          <label htmlFor="ifl-location">{t("items.filterLocation")}</label>
          <LocationPicker id="ifl-location" value={filter.locationId} onChange={(v) => onChange("locationId", v)}
            emptyLabel={t("items.allLocations")} extra={[{ id: "unplaced", label: t("locations.unplaced") }]} />
        </div>
        <div>
          <label htmlFor="ifl-category">{t("items.filterCategory")}</label>
          <select id="ifl-category" value={filter.category ?? ""} onChange={(e) => onChange("category", (e.target.value || null) as Category | null)}>
            <option value="">{t("items.allCategories")}</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{t(`items.category.${c}`)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="ifl-warranty">{t("items.filterWarranty")}</label>
          <select id="ifl-warranty" value={filter.warranty ?? ""} onChange={(e) => onChange("warranty", (e.target.value || null) as WarrantyStatus | null)}>
            <option value="">{t("items.anyWarranty")}</option>
            {WARRANTY.map((w) => <option key={w} value={w}>{t(`items.warranty.${w}`)}</option>)}
          </select>
        </div>
      </div>
    </details>
  );
}
