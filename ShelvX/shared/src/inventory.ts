/** Inventory documents, fixed values, field limits and validation (shared by app, rules tests and functions). */

export const LOCATION_KINDS = ["building", "room", "yard", "storage", "cabinet", "shelf", "box", "other"] as const;
export const CONDITIONS = ["new", "good", "worn", "broken"] as const;
export const CATEGORIES = ["tools", "electronics", "appliances", "garden", "home", "furniture", "sports", "automotive", "other"] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];
export type Condition = (typeof CONDITIONS)[number];
export type Category = (typeof CATEGORIES)[number];

/** Reference to a stored file: `path` is `households/{hid}/items/{itemId}/{fileId}` (see `itemFilePath`). */
export interface FileRef { path: string; contentType: string; size: number; originalName: string }
/** Document `households/{hid}/locations/{id}`. `T` is the platform timestamp type. */
export interface LocationDoc<T> {
  name: string; kind: LocationKind; parentId: string | null;
  createdAt: T; updatedAt: T; deletedAt: T | null;
}
/** Document `households/{hid}/items/{id}`. */
export interface ItemDoc<T> {
  name: string; description: string; quantity: number; condition: Condition;
  locationId: string; category: Category; brand: string; model: string; tags: string[];
  purchaseDate: string | null; warrantyExpiresOn: string | null; photo: FileRef | null; documents: FileRef[];
  createdBy: string; updatedBy: string; createdAt: T; updatedAt: T; deletedAt: T | null;
}
/** The fields a user edits on an item. */
export type ItemInput = Pick<ItemDoc<never>, "name" | "description" | "quantity" | "condition" | "locationId" |
  "category" | "brand" | "model" | "tags" | "purchaseDate" | "warrantyExpiresOn">;
export type ItemErrors = Partial<Record<keyof ItemInput, "required" | "tooLong" | "invalid" | "beforePurchase">>;

/** Field limits. Mirrored by `firestore.rules`. */
export const LIMITS = { name: 120, description: 2000, brand: 80, model: 80, tag: 30, tags: 10, quantity: 9999, locationName: 80 } as const;

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

const isOneOf = (list: readonly string[], v: unknown) => typeof v === "string" && list.includes(v);

/** Validates user input for an item. Returns an empty object when valid. */
export function validateItem(input: ItemInput): ItemErrors {
  const e: ItemErrors = {};
  if (!input.name.trim()) e.name = "required"; else if (input.name.length > LIMITS.name) e.name = "tooLong";
  if (input.description.length > LIMITS.description) e.description = "tooLong";
  if (input.brand.length > LIMITS.brand) e.brand = "tooLong";
  if (input.model.length > LIMITS.model) e.model = "tooLong";
  if (!input.locationId) e.locationId = "required";
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > LIMITS.quantity) e.quantity = "invalid";
  if (!isOneOf(CATEGORIES, input.category)) e.category = "invalid";
  if (!isOneOf(CONDITIONS, input.condition)) e.condition = "invalid";
  if (input.tags.length > LIMITS.tags || input.tags.some((t) => t.length > LIMITS.tag)) e.tags = "tooLong";
  else if (input.tags.some((t) => !t.trim())) e.tags = "invalid";
  for (const f of ["purchaseDate", "warrantyExpiresOn"] as const) {
    const v = input[f];
    if (v !== null && !isIsoDate(v)) e[f] = "invalid";
  }
  if (!e.purchaseDate && !e.warrantyExpiresOn && input.purchaseDate && input.warrantyExpiresOn &&
      input.warrantyExpiresOn < input.purchaseDate) e.warrantyExpiresOn = "beforePurchase";
  return e;
}
