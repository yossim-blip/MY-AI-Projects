import { expect, test } from "vitest";
import { isIsoDate, validateItem, type ItemInput } from "./inventory";

const ok: ItemInput = { name: "Drill", description: "", quantity: 1, condition: "good", locationId: "loc1",
  category: "tools", brand: "", model: "", tags: [], purchaseDate: null, warrantyExpiresOn: null };

test("a valid item has no errors", () => expect(validateItem(ok)).toEqual({}));
test("blank name is required", () => expect(validateItem({ ...ok, name: "   " })).toEqual({ name: "required" }));
test("name too long", () => expect(validateItem({ ...ok, name: "x".repeat(121) })).toEqual({ name: "tooLong" }));
test("unknown location is required", () => expect(validateItem({ ...ok, locationId: "" })).toEqual({ locationId: "required" }));
test.each([0, 1.5, 10000, Number.NaN])("quantity %s is invalid", (quantity) =>
  expect(validateItem({ ...ok, quantity })).toEqual({ quantity: "invalid" }));
test("11 tags are too many", () =>
  expect(validateItem({ ...ok, tags: Array.from({ length: 11 }, (_, i) => `t${i}`) })).toEqual({ tags: "tooLong" }));
test("a tag over 30 characters is too long", () =>
  expect(validateItem({ ...ok, tags: ["x".repeat(31)] })).toEqual({ tags: "tooLong" }));
test("a blank tag is invalid", () => expect(validateItem({ ...ok, tags: [" "] })).toEqual({ tags: "invalid" }));
test("2026-02-30 is not a date", () => {
  expect(isIsoDate("2026-02-30")).toBe(false);
  expect(isIsoDate("2028-02-29")).toBe(true);
  expect(isIsoDate("2026-2-3")).toBe(false);
  expect(validateItem({ ...ok, purchaseDate: "2026-02-30" })).toEqual({ purchaseDate: "invalid" });
});
test("expiry before purchase", () =>
  expect(validateItem({ ...ok, purchaseDate: "2026-05-01", warrantyExpiresOn: "2026-04-30" }))
    .toEqual({ warrantyExpiresOn: "beforePurchase" }));
test("unknown category and condition are invalid", () =>
  expect(validateItem({ ...ok, category: "x" as never, condition: "y" as never })).toEqual({ category: "invalid", condition: "invalid" }));
