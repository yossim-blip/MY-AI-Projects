import { expect, test } from "vitest";
import { addDays, daysLeft, dueThreshold, isAlertHour, reminderId, warrantyLists } from "./alerts";

test.each([[-1, null], [0, 7], [7, 7], [8, 14], [14, 14], [15, 30], [30, 30], [31, null]] as const)("%i days left is at threshold %s", (d, t) => expect(dueThreshold(d)).toBe(t));
test("days left count calendar days, also over a clock change and a year end", () => {
  expect(daysLeft("2026-12-17", "2026-12-17")).toBe(0);
  expect(daysLeft("2027-01-01", "2026-12-31")).toBe(1);
  expect(daysLeft("2027-03-29", "2027-03-25")).toBe(4);
  expect(daysLeft("2026-12-16", "2026-12-17")).toBe(-1);
  expect(addDays("2026-12-17", 30)).toBe("2027-01-16");
});
test.each([
  ["Asia/Jerusalem", "2026-12-17T06:59:00Z", false], ["Asia/Jerusalem", "2026-12-17T07:00:00Z", true], ["Asia/Jerusalem", "2026-12-17T09:59:00Z", true], ["Asia/Jerusalem", "2026-12-17T10:00:00Z", false],
  ["Asia/Jerusalem", "2026-07-01T06:00:00Z", true], // summer time
  ["America/New_York", "2027-03-13T13:30:00Z", false], ["America/New_York", "2027-03-14T13:30:00Z", true], // the clock moved that night
  ["Pacific/Kiritimati", "2026-12-16T19:00:00Z", true], ["Asia/Kolkata", "2026-12-17T03:30:00Z", true],
  ["UTC", "2026-12-17T00:00:00Z", false], ["Not/AZone", "2026-12-17T09:00:00Z", true],
] as const)("%s at %s: %s", (zone, at, expected) => expect(isAlertHour(zone, new Date(at))).toBe(expected));
test("a changed date gives another id", () => {
  expect(reminderId("i1", "2027-01-01", 7)).toBe("i1_2027-01-01_7");
  expect(reminderId("i1", "2027-01-02", 7)).not.toBe(reminderId("i1", "2027-01-01", 7));
});
test("lists: soon is nearest first and includes today and day 30, expired is latest first", () => {
  const i = (id: string, warrantyExpiresOn: string | null) => ({ id, warrantyExpiresOn });
  const { soon, expired } = warrantyLists([
    i("d30", "2027-01-16"), i("d31", "2027-01-17"), i("today", "2026-12-17"), i("none", null), i("old", "2025-01-01"), i("yesterday", "2026-12-16"), i("d5", "2026-12-22"),
  ], "2026-12-17");
  expect(soon.map((x) => x.id)).toEqual(["today", "d5", "d30"]);
  expect(expired.map((x) => x.id)).toEqual(["yesterday", "old"]);
});
