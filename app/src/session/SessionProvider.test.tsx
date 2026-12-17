import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let authCallback: (u: unknown) => void = () => {};
const fbSignOut = vi.hoisted(() => vi.fn());
const m = vi.hoisted(() => ({
  watchReady: vi.fn((..._a: unknown[]) => () => {}), loadHousehold: vi.fn(),
  runSetup: vi.fn((): Promise<unknown> => new Promise(() => {})), // by default setup never finishes: only auth transitions matter
}));
vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => void) => { authCallback = cb; return () => {}; },
  signOut: fbSignOut,
}));
vi.mock("../firebase", () => ({ auth: {} }));
const push = vi.hoisted(() => ({ refreshPush: vi.fn(), unsubscribeDevice: vi.fn(async () => {}), dropForeignPush: vi.fn() }));
vi.mock("../alerts/pushClient", () => push);
vi.mock("../i18n", () => ({ setLocale: vi.fn() }));
vi.mock("../inventory/localData", () => ({ hasPendingChanges: vi.fn(), wipeLocalData: vi.fn() }));
vi.mock("./bootstrapClient", () => ({
  refreshAuth: vi.fn(), watchReady: m.watchReady, loadHousehold: m.loadHousehold,
  runSetup: m.runSetup,
}));

import { SessionProvider, useSession } from "./SessionProvider";
import { WIPE_FLAG } from "../inventory/bootWipe";

describe("SessionProvider", () => {
  const reload = vi.fn();
  beforeEach(() => {
    reload.mockClear();
    localStorage.clear();
    Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, reload } });
  });

  it("reloads when the user signs out in another tab, whose wipe terminates this tab's Firestore", () => {
    render(<SessionProvider><div /></SessionProvider>);
    authCallback({ uid: "u1", email: "a@b.c" });
    authCallback(null);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("wipes the device when the server ended the session, also when that happened while the app was closed", () => {
    localStorage.clear();
    render(<SessionProvider><div /></SessionProvider>);
    authCallback(null);
    expect(reload).not.toHaveBeenCalled(); // nobody was signed in and nothing is stored
    authCallback({ uid: "u1", email: "a@b.c" });
    authCallback(null);
    expect(localStorage.getItem(WIPE_FLAG)).toBe("1");
    expect(reload).toHaveBeenCalledTimes(1);

    localStorage.clear();
    localStorage.setItem("shelvx.sync.u1.h1.items", "{}");
    render(<SessionProvider><div /></SessionProvider>);
    authCallback(null);
    expect(localStorage.getItem(WIPE_FLAG)).toBe("1");
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("tells push who is here at every start, so a session that ended elsewhere stops this device's alerts", () => {
    render(<SessionProvider><div /></SessionProvider>);
    authCallback(null);
    expect(push.dropForeignPush).toHaveBeenLastCalledWith(null);
    authCallback({ uid: "u2", email: "a@b.c" });
    expect(push.dropForeignPush).toHaveBeenLastCalledWith("u2");
  });

  describe("signOut", () => {
    let signOut: ReturnType<typeof useSession>["signOut"];
    const Probe = () => { signOut = useSession().signOut; return null; };
    beforeEach(() => { localStorage.clear(); fbSignOut.mockReset(); });

    it("arms the wipe flag before signing out, so closing the app midway cannot leave data behind", async () => {
      let flagDuringSignOut: string | null = null;
      fbSignOut.mockImplementation(async () => { flagDuringSignOut = localStorage.getItem(WIPE_FLAG); });
      render(<SessionProvider><Probe /></SessionProvider>);
      await signOut({ discardPending: true });
      expect(flagDuringSignOut).toBe("1");
    });
    it("ends this device's alerts before signing out", async () => {
      const order: string[] = [];
      push.unsubscribeDevice.mockImplementationOnce(async () => { order.push("push"); });
      fbSignOut.mockImplementation(async () => { order.push("auth"); });
      render(<SessionProvider><Probe /></SessionProvider>);
      authCallback({ uid: "u1", email: "a@b.c" });
      await signOut({ discardPending: true });
      expect(order).toEqual(["push", "auth"]);
    });
    it("withdraws the flag and still lets the user try again when sign-out fails", async () => {
      fbSignOut.mockRejectedValue(new Error("network"));
      render(<SessionProvider><Probe /></SessionProvider>);
      await expect(signOut({ discardPending: true })).rejects.toThrow("network");
      expect(localStorage.getItem(WIPE_FLAG)).toBeNull();
    });
  });

  describe("when the active household changes", () => {
    const Show = () => {
      const { session: s } = useSession();
      return <p>{s.status === "ready" ? `${s.profile.activeHouseholdId}:${s.household.name}` : s.status}</p>;
    };
    const ready = async () => {
      m.runSetup.mockResolvedValueOnce({ status: "ready", profile: { activeHouseholdId: "h1", locale: "en" }, household: { name: "One" } });
      render(<SessionProvider><Show /></SessionProvider>);
      await act(async () => authCallback({ uid: "u1", email: "a@b.c", emailVerified: true }));
      expect(screen.getByText("h1:One")).toBeInTheDocument();
      return m.watchReady.mock.lastCall![2] as (p: unknown) => void;
    };
    it("profile and household are replaced together", async () => {
      const onProfile = await ready();
      let finish: (h: unknown) => void = () => {};
      m.loadHousehold.mockReturnValueOnce(new Promise((r) => { finish = r; }));
      act(() => onProfile({ activeHouseholdId: "h2", locale: "en" }));
      expect(screen.getByText("h1:One")).toBeInTheDocument(); // never the new id with the old name and owner
      await act(async () => finish({ name: "Two" }));
      expect(screen.getByText("h2:Two")).toBeInTheDocument();
    });
    it("a change that the server takes back leaves the first household", async () => {
      const onProfile = await ready();
      let finish: (h: unknown) => void = () => {};
      m.loadHousehold.mockReturnValueOnce(new Promise((r) => { finish = r; }));
      act(() => onProfile({ activeHouseholdId: "h2", locale: "en" }));
      act(() => onProfile({ activeHouseholdId: "h1", locale: "en" }));
      await act(async () => finish({ name: "Two" }));
      expect(screen.getByText("h1:One")).toBeInTheDocument();
    });
    it("a household that cannot be loaded leads to the retry screen", async () => {
      const onProfile = await ready();
      m.loadHousehold.mockRejectedValueOnce(new Error("offline"));
      await act(async () => onProfile({ activeHouseholdId: "h2", locale: "en" }));
      expect(screen.getByText("setup_error")).toBeInTheDocument();
    });
  });

  it("does not reload on first load without a user", () => {
    render(<SessionProvider><div /></SessionProvider>);
    authCallback(null);
    expect(reload).not.toHaveBeenCalled();
  });
});
