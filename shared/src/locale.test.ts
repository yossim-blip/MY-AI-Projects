import { expect, test } from "vitest";
import { resolveLocale } from "./locale";
import { normalizeEmail } from "./email";

test.each([
  [["he-IL"], "he"], [["iw"], "he"], [["en-US"], "en"],
  [["es-ES"], "en"], [["es-ES", "he"], "he"], [[], "en"],
])("resolveLocale(%j) is %s", (input, expected) => {
  expect(resolveLocale(input)).toBe(expected);
});
test("normalizeEmail trims and lowercases", () => {
  expect(normalizeEmail(" Dana@Example.COM ")).toBe("dana@example.com");
});
