import assert from "node:assert/strict";
import { test } from "node:test";
import { runTime } from "./run-alerts.mjs";

test("the job runs in the morning of today unless a time is given", () => {
  assert.equal(runTime([], new Date("2026-12-17T22:00:00Z")).toISOString(), "2026-12-17T07:30:00.000Z");
  assert.equal(runTime(["--at", "2027-01-05T08:00:00Z"]).toISOString(), "2027-01-05T08:00:00.000Z");
});
test("a bad or missing time is refused", () => {
  assert.throws(() => runTime(["--at", "tomorrow"]), /Usage/);
  assert.throws(() => runTime(["--at"]), /Usage/);
});
