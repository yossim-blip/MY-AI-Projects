import { expect, test } from "vitest";
import { todayIn, warrantyStatus } from "./warranty";

test.each([[null, "none"], ["2027-01-17", "active"], ["2027-01-16", "expiring_soon"],
  ["2026-12-17", "expiring_soon"], ["2026-12-16", "expired"]])("warranty %s is %s", (d, s) =>
  expect(warrantyStatus(d, "2026-12-17")).toBe(s));

test("today follows the household time zone", () => {
  const now = new Date("2026-12-17T22:30:00Z");
  expect(todayIn("Asia/Jerusalem", now)).toBe("2026-12-18");
  expect(todayIn("UTC", now)).toBe("2026-12-17");
});

test("an invalid time zone falls back to UTC", () => {
  expect(todayIn("Not/AZone", new Date("2026-12-17T22:30:00Z"))).toBe("2026-12-17");
});
