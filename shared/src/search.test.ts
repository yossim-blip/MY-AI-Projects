import { expect, test } from "vitest";
import { filterItems, normalizeText, type ItemFilter } from "./search";
import { buildTree } from "./tree";
import type { ItemInput } from "./inventory";

const base: ItemInput = { name: "", description: "", quantity: 1, condition: "good", locationId: "garage",
  category: "tools", brand: "", model: "", tags: [], purchaseDate: null, warrantyExpiresOn: null };
const tree = buildTree([
  { id: "house", name: "House", kind: "building", parentId: null },
  { id: "garage", name: "Garage", kind: "room", parentId: "house" },
  { id: "shelf", name: "Shelf 1", kind: "shelf", parentId: "garage" },
]);
const none: ItemFilter = { text: "", locationId: null, category: null, warranty: null };
const items: ItemInput[] = [
  { ...base, name: "מַקְדֵּחָה", brand: "Bosch", model: "GSB-18", tags: ["power"], description: "cordless", locationId: "shelf" },
  { ...base, name: "Hammer", category: "home", locationId: "garage", warrantyExpiresOn: "2026-12-20" },
  { ...base, name: "Lost thing", locationId: "deleted-loc" },
];
const find = (f: Partial<ItemFilter>) =>
  filterItems(items, { ...none, ...f }, tree, "2026-12-17").map((i) => i.name);

test("normalizeText strips niqqud, case and extra spaces", () => {
  expect(normalizeText("  מַקְדֵּחָה  BOSCH ")).toBe("מקדחה bosch");
  expect(normalizeText("Café")).toBe("cafe");
});
test("normalizeText treats hyphens, maqaf and slashes as spaces and ignores quotes and direction marks", () => {
  expect(normalizeText("כלי-עבודה")).toBe("כלי עבודה");
  expect(normalizeText("כלי\u05BEעבודה")).toBe("כלי עבודה");
  expect(normalizeText("a/b")).toBe("a b");
  expect(normalizeText("מק\"ט")).toBe("מקט");
  expect(normalizeText("מק\u05F4ט")).toBe("מקט");
  expect(normalizeText("צ\u05F3ק")).toBe("צק");
  expect(normalizeText("\u200Fשלום\u200E \u202Aעולם\u202C \u2066x\u2069")).toBe("שלום עולם x");
});
test("search ignores niqqud, case and extra spaces, and matches all words", () => {
  expect(find({ text: "bosch מקדחה" })).toEqual(["מַקְדֵּחָה"]);
  expect(find({ text: "  BOSCH   מקדחה  " })).toEqual(["מַקְדֵּחָה"]);
  expect(find({ text: "bosch hammer" })).toEqual([]);
});
test("text also matches brand, model, description, tags and location path", () => {
  for (const t of ["gsb", "cordless", "power", "house", "garage"]) expect(find({ text: t })).toContain("מַקְדֵּחָה");
});
test("a location includes items in its descendants", () => {
  expect(find({ locationId: "garage" }).sort()).toEqual(["Hammer", "מַקְדֵּחָה"].sort());
  expect(find({ locationId: "shelf" })).toEqual(["מַקְדֵּחָה"]);
});
test("unplaced returns items whose location is unknown", () => {
  expect(find({ locationId: "unplaced" })).toEqual(["Lost thing"]);
});
test("category and warranty filters combine", () => {
  expect(find({ category: "home" })).toEqual(["Hammer"]);
  expect(find({ warranty: "expiring_soon" })).toEqual(["Hammer"]);
  expect(find({ category: "tools", warranty: "expiring_soon" })).toEqual([]);
});
test("results sort by name using Hebrew and English collation", () => {
  expect(find({})).toEqual(["מַקְדֵּחָה", "Hammer", "Lost thing"]);
});
test("5,000 items filter in under 100 ms", () => {
  const many = Array.from({ length: 5000 }, (_, i) => ({ ...base, name: `Item ${i}`, brand: i % 7 ? "Acme" : "Bosch", locationId: i % 2 ? "shelf" : "garage" }));
  filterItems(many, none, tree, "2026-12-17"); // warm up
  const t0 = performance.now();
  const r = filterItems(many, { ...none, text: "bosch item", locationId: "house" }, tree, "2026-12-17");
  expect(performance.now() - t0).toBeLessThan(100);
  expect(r.length).toBe(Math.ceil(5000 / 7));
});
