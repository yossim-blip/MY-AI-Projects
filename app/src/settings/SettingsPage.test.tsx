import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const m = vi.hoisted(() => ({
  api: { saveLocale: vi.fn(), saveMarketingOptIn: vi.fn(), renameHousehold: vi.fn() },
  signOut: vi.fn(),
  owner: "dana", admin: false,
}));
vi.mock("../alerts/AlertSettings", () => ({ AlertSettings: () => null })); // has its own tests
vi.mock("../admin/useIsAdmin", () => ({ useIsAdmin: () => m.admin }));
vi.mock("../firebase", () => ({ db: {} }));
vi.mock("./settingsApi", async (original) => ({ persist: (await original<typeof import("./settingsApi")>()).persist, ...m.api, CONSENT_TEXT_VERSION: "2026-12-v1" }));
vi.mock("../session/SessionProvider", () => ({
  useSession: () => ({
    session: {
      status: "ready", uid: "dana", email: "dana@example.com", emailVerified: true,
      profile: { displayName: "Dana", locale: "he", activeHouseholdId: "h1", marketingOptIn: { granted: false } },
      household: { name: "My home", ownerUid: m.owner },
    },
    retrySetup: vi.fn(), signOut: m.signOut,
  }),
}));

import { initI18n, setLocale } from "../i18n";
import { SettingsPage } from "./SettingsPage";

beforeEach(async () => {
  localStorage.clear();
  m.owner = "dana";
  for (const f of [...Object.values(m.api), m.signOut]) f.mockReset().mockResolvedValue(undefined);
  await initI18n();
  await setLocale("en");
});

describe("SettingsPage", () => {
  test("only an administrator sees the way to the administration screens", () => {
    const { unmount } = render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    expect(screen.queryByRole("link", { name: "Administration" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Delete account" })).toHaveAttribute("href", "/delete-account");
    unmount(); m.admin = true;
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Administration" })).toHaveAttribute("href", "/admin");
    m.admin = false;
  });
  test("choosing Hebrew saves the locale and flips the direction", async () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    await userEvent.selectOptions(screen.getByLabelText("Language"), "he");
    expect(m.api.saveLocale).toHaveBeenCalledWith("dana", "he");
    expect(document.documentElement).toHaveAttribute("dir", "rtl");
  });
  test("a saved language change shows a confirmation", async () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    await userEvent.selectOptions(screen.getByLabelText("Language"), "he");
    expect(await screen.findByRole("status")).toBeInTheDocument();
  });
  test("consent switch starts off and saves when turned on", async () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    const sw = screen.getByRole("switch");
    expect(sw).not.toBeChecked();
    await userEvent.click(sw);
    expect(m.api.saveMarketingOptIn).toHaveBeenCalledWith("dana", true);
  });
  test("failed consent save returns the switch to off and shows an alert", async () => {
    m.api.saveMarketingOptIn.mockRejectedValue(new Error("denied"));
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    await userEvent.click(screen.getByRole("switch"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("switch")).not.toBeChecked();
  });
  test("household name is editable for the owner and read-only otherwise", () => {
    const { unmount } = render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    expect(screen.getByLabelText("Household name")).not.toHaveAttribute("readonly");
    unmount();
    m.owner = "someone-else";
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    expect(screen.getByLabelText("Household name")).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });
  test("a household name of only spaces shows validation and does not save", async () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    const input = screen.getByLabelText("Household name");
    await userEvent.clear(input);
    await userEvent.type(input, "   ");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a name");
    expect(m.api.renameHousehold).not.toHaveBeenCalled();
  });
  test("a valid new name is saved trimmed", async () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    const input = screen.getByLabelText("Household name");
    await userEvent.clear(input);
    await userEvent.type(input, "  Beach house ");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(m.api.renameHousehold).toHaveBeenCalledWith("h1", "Beach house");
  });
  test("sign-out button calls signOut once", async () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(m.signOut).toHaveBeenCalledTimes(1);
  });

  test("sign-out with unsynced changes warns; Stay keeps the session", async () => {
    m.signOut.mockResolvedValueOnce("has_pending");
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/not synced yet/);
    expect(m.signOut).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Stay" }));
    expect(screen.queryByRole("button", { name: "Sign out and discard" })).not.toBeInTheDocument();
    expect(m.signOut).toHaveBeenCalledTimes(1);
  });

  test("Sign out and discard signs out with discardPending", async () => {
    m.signOut.mockResolvedValueOnce("has_pending");
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await userEvent.click(screen.getByRole("button", { name: "Sign out and discard" }));
    expect(m.signOut).toHaveBeenLastCalledWith({ discardPending: true });
  });

  describe("while offline", () => {
    beforeEach(() => { vi.spyOn(navigator, "onLine", "get").mockReturnValue(false); });
    afterEach(() => { vi.restoreAllMocks(); });

    test("a change that never settles is reported at once as saved on this device, not as saved", async () => {
      m.api.saveMarketingOptIn.mockReturnValue(new Promise(() => {}));
      render(<MemoryRouter><SettingsPage /></MemoryRouter>);
      await userEvent.click(screen.getByRole("switch"));
      expect(await screen.findByRole("status")).toHaveTextContent("Saved on this device");
      expect(screen.getByRole("switch")).toBeChecked();
    });
    test("a later rejection restores the old value and shows an alert", async () => {
      let reject: (e: Error) => void = () => {};
      m.api.saveMarketingOptIn.mockReturnValue(new Promise((_, r) => { reject = r; }));
      render(<MemoryRouter><SettingsPage /></MemoryRouter>);
      await userEvent.click(screen.getByRole("switch"));
      await screen.findByRole("status");
      reject(new Error("denied"));
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.getByRole("switch")).not.toBeChecked();
    });
    test("a language change offline shows the local-save message without waiting", async () => {
      m.api.saveLocale.mockReturnValue(new Promise(() => {}));
      render(<MemoryRouter><SettingsPage /></MemoryRouter>);
      await userEvent.selectOptions(screen.getByLabelText("Language"), "he");
      expect(await screen.findByRole("status")).toBeInTheDocument();
      expect(document.documentElement).toHaveAttribute("dir", "rtl");
    });
  });

  test("a failed language save returns to the previous language and shows an alert", async () => {
    m.api.saveLocale.mockRejectedValueOnce(new Error("offline"));
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    await userEvent.selectOptions(screen.getByLabelText("Language"), "he");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute("dir", "ltr");
    expect(document.documentElement).toHaveAttribute("lang", "en");
  });
});
