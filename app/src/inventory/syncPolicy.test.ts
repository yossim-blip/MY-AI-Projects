import { expect, test } from "vitest";
import { advance, chooseSync } from "./syncPolicy";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

test("no state -> full sync", () => expect(chooseSync(null, NOW)).toEqual({ mode: "full" }));
test("last sync 31 days ago -> full sync", () =>
  expect(chooseSync({ cursorMs: NOW - 31 * DAY, lastSyncMs: NOW - 31 * DAY }, NOW)).toEqual({ mode: "full" }));
test("last sync 1 day ago -> delta from cursor minus 60 s", () =>
  expect(chooseSync({ cursorMs: NOW - 2 * DAY, lastSyncMs: NOW - DAY }, NOW)).toEqual({ mode: "delta", sinceMs: NOW - 2 * DAY - 60_000 }));
test("exactly 30 days is still a delta", () =>
  expect(chooseSync({ cursorMs: 5, lastSyncMs: NOW - 30 * DAY }, NOW).mode).toBe("delta"));

test("advance keeps the newest timestamp", () =>
  expect(advance({ cursorMs: 100, lastSyncMs: 1 }, [50, 300, 200], NOW)).toEqual({ cursorMs: 300, lastSyncMs: NOW }));
test("advance never moves backwards", () =>
  expect(advance({ cursorMs: 500, lastSyncMs: 1 }, [10, 20], NOW).cursorMs).toBe(500));
test("an empty list only updates lastSyncMs", () =>
  expect(advance({ cursorMs: 500, lastSyncMs: 1 }, [], NOW)).toEqual({ cursorMs: 500, lastSyncMs: NOW }));
test("from no state, an empty list starts at cursor 0", () =>
  expect(advance(null, [], NOW)).toEqual({ cursorMs: 0, lastSyncMs: NOW }));
