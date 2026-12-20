import { expect, test } from "vitest";
import { inviteLink, isInviteToken } from "./sharing";

const token = "A".repeat(41) + "-_";
test("a code is exactly 43 base64url characters", () => {
  expect(isInviteToken(token)).toBe(true);
  for (const bad of ["", token + "A", token.slice(1), token.replace("-", "+"), token.replace("-", "/"), 5, null, undefined]) expect(isInviteToken(bad)).toBe(false);
});
test("the code travels after #, where it is never sent to a server", () => {
  const url = new URL(inviteLink("https://shelvx.example", token));
  expect(url.pathname).toBe("/invite");
  expect(url.hash).toBe(`#${token}`);
  expect(url.search).toBe("");
});
