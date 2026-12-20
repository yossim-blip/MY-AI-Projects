/** Text normalization and item filtering (runs on the device, over the cached inventory). */
import type { Category, ItemInput } from "./inventory";
import type { LocationTree } from "./tree";
import { warrantyStatus, type WarrantyStatus } from "./warranty";

export interface ItemFilter {
  text: string; locationId: string | null | "unplaced"; category: Category | null; warranty: WarrantyStatus | null;
}

/**
 * Lowercase, no diacritics or niqqud, single spaces. Hyphens, maqaf and slashes count as spaces; quotes, geresh,
 * gershayim and direction marks are dropped, so `מק"ט`, `מק״ט` and `מקט` are the same word.
 */
export function normalizeText(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069"'\u05F3\u05F4\u2018\u2019\u201C\u201D]/g, "")
    .replace(/[-\u05BE\u2010-\u2015/]/g, " ").replace(/\s+/g, " ").trim();
}

const collator = new Intl.Collator(["he", "en"]);
const haystackCache = new WeakMap<object, { text: string }>();

/**
 * Items matching every part of the filter, sorted by name. A location filter includes its descendants;
 * `"unplaced"` returns items whose location is unknown. Text must match every word in the name, brand,
 * model, description, tags or location path.
 */
export function filterItems<I extends ItemInput>(items: readonly I[], filter: ItemFilter, tree: LocationTree, today: string): I[] {
  const words = normalizeText(filter.text).split(" ").filter(Boolean);
  const scope = filter.locationId && filter.locationId !== "unplaced"
    ? new Set([filter.locationId, ...tree.descendantsOf(filter.locationId)]) : null;
  const paths = new Map<string, string>();
  const pathText = (id: string) => paths.get(id) ?? paths.set(id, normalizeText(tree.pathOf(id).join(" "))).get(id)!;

  const out = items.filter((item) => {
    if (filter.category && item.category !== filter.category) return false;
    if (filter.warranty && warrantyStatus(item.warrantyExpiresOn, today) !== filter.warranty) return false;
    if (filter.locationId === "unplaced") { if (tree.has(item.locationId)) return false; }
    else if (scope && !scope.has(item.locationId)) return false;
    if (!words.length) return true;
    let h = haystackCache.get(item);
    if (!h) {
      h = { text: normalizeText([item.name, item.brand, item.model, item.description, ...item.tags].join(" ")) };
      haystackCache.set(item, h);
    }
    const all = `${h.text} ${pathText(item.locationId)}`;
    return words.every((w) => all.includes(w));
  });
  return out.sort((a, b) => collator.compare(a.name, b.name));
}
