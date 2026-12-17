import { beforeEach, expect, test } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { captureInvite, clearInvite, readInvite, usePendingInvite } from "./pendingInvite";

const code = "A".repeat(43);
beforeEach(() => { localStorage.clear(); window.history.replaceState(null, "", "/"); });

test("the code of an opened link is remembered and leaves the address bar", () => {
  window.history.replaceState(null, "", `/invite#${code}`);
  const { result } = renderHook(() => usePendingInvite());
  expect(result.current).toBeNull();
  act(() => captureInvite());
  expect(result.current).toBe(code);
  expect(window.location.href).not.toContain(code);
  act(() => clearInvite());
  expect(result.current).toBeNull();
});
test("a damaged link is remembered too, so the page can explain it", () => {
  window.history.replaceState(null, "", "/invite#abc");
  captureInvite();
  expect(readInvite()).toBe("abc");
});
test("other pages, and /invite without a code, change nothing", () => {
  for (const url of [`/items#${code}`, "/invite"]) {
    window.history.replaceState(null, "", url);
    captureInvite();
    expect(readInvite()).toBeNull();
  }
});
