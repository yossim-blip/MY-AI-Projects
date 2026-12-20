import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const m = vi.hoisted(() => ({ support: "ready", here: false, pushEnabled: false, enable: vi.fn(), disable: vi.fn(), email: vi.fn() }));
vi.mock("../firebase", () => ({ db: {} }));
vi.mock("./pushClient", () => ({ pushSupport: () => m.support, isPushOnHere: () => m.here, enablePush: m.enable, disablePush: m.disable }));
vi.mock("../settings/settingsApi", async (original) => ({ persist: (await original<typeof import("../settings/settingsApi")>()).persist, saveEmailEnabled: m.email }));
vi.mock("../session/SessionProvider", () => ({
  useSession: () => ({ session: { status: "ready", uid: "u1", email: "dana@example.com", profile: { pushEnabled: m.pushEnabled, emailEnabled: true } } }),
}));
import { initI18n, setLocale } from "../i18n";
import { AlertSettings } from "./AlertSettings";

const push = () => screen.getByRole("switch", { name: "Notifications on this device" });
const email = () => screen.getByRole("switch", { name: /Email to dana@example.com/ });
beforeEach(async () => {
  Object.assign(m, { support: "ready", here: false, pushEnabled: false });
  for (const f of [m.enable, m.disable, m.email]) f.mockReset().mockResolvedValue(undefined);
  localStorage.clear(); await initI18n(); await setLocale("en");
});
afterEach(() => vi.restoreAllMocks());

test("turning notifications on and off", async () => {
  m.enable.mockResolvedValue("on");
  render(<AlertSettings />);
  expect(push()).not.toBeChecked();
  await userEvent.click(push());
  expect(m.enable).toHaveBeenCalledWith("u1");
  expect(push()).toBeChecked();
  await userEvent.click(push());
  expect(m.disable).toHaveBeenCalledWith("u1");
  expect(push()).not.toBeChecked();
});
test("on here only when both this device and the account say so", () => {
  m.here = true;
  const { unmount } = render(<AlertSettings />);
  expect(push()).not.toBeChecked();
  unmount(); m.pushEnabled = true;
  render(<AlertSettings />);
  expect(push()).toBeChecked();
});
test.each([["dismissed", /not allowed/], ["denied", /blocked/]])("a refusal (%s) is explained and the switch stays off", async (result, text) => {
  m.enable.mockResolvedValue(result);
  render(<AlertSettings />);
  await userEvent.click(push());
  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(push()).not.toBeChecked();
});
test.each([["denied", /blocked/], ["needs_install", /Add to Home Screen/], ["unsupported", /does not support/]])("%s: the switch is disabled and the page says what to do", (support, text) => {
  m.support = support;
  render(<AlertSettings />);
  expect(push()).toBeDisabled();
  expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument(); // a standing explanation is not an announcement
});
test("a failure is shown and the switch goes back", async () => {
  m.enable.mockRejectedValue(new Error("x"));
  render(<AlertSettings />);
  await userEvent.click(push());
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(push()).not.toBeChecked();
});
test("email can be turned off, and goes back when the server refuses", async () => {
  render(<AlertSettings />);
  expect(email()).toBeChecked();
  await userEvent.click(email());
  expect(m.email).toHaveBeenCalledWith("u1", false);
  expect(email()).not.toBeChecked();
  m.email.mockRejectedValue(new Error("denied"));
  await userEvent.click(email());
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(email()).not.toBeChecked();
});
test("offline, notifications wait for a connection but email can be changed", () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  render(<AlertSettings />);
  expect(push()).toBeDisabled();
  expect(screen.getByText(/Connect to the internet/)).toBeInTheDocument();
  expect(email()).toBeEnabled();
});
