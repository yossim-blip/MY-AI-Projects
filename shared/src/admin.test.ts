import { expect, test } from "vitest";
import { reportCode, screenOf } from "./admin";

test.each([["/items/Ab12/edit", "/items/:id/edit"], ["/items/Ab12", "/items/:id"], ["/items/new", "/items/new"], ["/locations/x9", "/locations/:id"], ["/settings", "/settings"], ["/invite", "/invite"]])(
  "screen %s is reported as %s", (a, b) => expect(screenOf(a)).toBe(b));
test("an error is reported by its code or name, never by its message", () => {
  expect(reportCode(Object.assign(new Error("Grandma's ring"), { code: "storage/unknown" }))).toBe("storage/unknown");
  expect(reportCode(new TypeError("Grandma's ring"))).toBe("TypeError");
  for (const odd of [null, "Grandma's ring", {}, { code: "" }]) expect(reportCode(odd)).toBe("unknown");
});
