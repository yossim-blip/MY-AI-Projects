import assert from "node:assert/strict";
import { test } from "node:test";
import { parseArgs } from "./make-admin.mjs";

test("the address is normalized, and --remove withdraws", () => {
  assert.deepEqual(parseArgs([" Dana@Example.com "]), { email: "dana@example.com", remove: false });
  assert.deepEqual(parseArgs(["--remove", "dana@example.com"]), { email: "dana@example.com", remove: true });
});
test("a missing address is refused", () => {
  assert.throws(() => parseArgs([]), /Usage/);
  assert.throws(() => parseArgs(["--remove"]), /Usage/);
});
