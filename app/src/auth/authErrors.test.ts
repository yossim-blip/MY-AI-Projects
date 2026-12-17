import { expect, test } from "vitest";
import { authErrorKey } from "./authErrors";

test("unknown errors map to the generic key", () =>
  expect(authErrorKey("auth/something-new")).toBe("auth.error.generic"));
test("closing the Google popup is a cancellation", () =>
  expect(authErrorKey("auth/popup-closed-by-user")).toBe("auth.error.cancelled"));
test.each([
  ["auth/invalid-credential", "invalidCredentials"], ["auth/user-not-found", "invalidCredentials"],
  ["auth/wrong-password", "invalidCredentials"], ["auth/email-already-in-use", "emailInUse"],
  ["auth/weak-password", "weakPassword"], ["auth/cancelled-popup-request", "cancelled"],
  ["auth/network-request-failed", "network"], ["auth/too-many-requests", "tooMany"],
])("%s maps to %s", (code, key) => expect(authErrorKey(code)).toBe(`auth.error.${key}`));
