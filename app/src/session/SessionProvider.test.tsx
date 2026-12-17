import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let authCallback: (u: unknown) => void = () => {};
vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => void) => { authCallback = cb; return () => {}; },
  signOut: vi.fn(),
}));
vi.mock("../firebase", () => ({ auth: {} }));
vi.mock("../i18n", () => ({ setLocale: vi.fn() }));
vi.mock("../inventory/localData", () => ({ hasPendingChanges: vi.fn(), wipeLocalData: vi.fn() }));
vi.mock("./bootstrapClient", () => ({
  refreshAuth: vi.fn(), watchReady: vi.fn(() => () => {}),
  runSetup: vi.fn(() => new Promise(() => {})), // setup never finishes: only auth transitions matter here
}));

import { SessionProvider } from "./SessionProvider";

describe("SessionProvider", () => {
  const reload = vi.fn();
  beforeEach(() => {
    reload.mockClear();
    Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, reload } });
  });

  it("reloads when the user signs out in another tab, whose wipe terminates this tab's Firestore", () => {
    render(<SessionProvider><div /></SessionProvider>);
    authCallback({ uid: "u1", email: "a@b.c" });
    authCallback(null);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload on first load without a user", () => {
    render(<SessionProvider><div /></SessionProvider>);
    authCallback(null);
    expect(reload).not.toHaveBeenCalled();
  });
});
