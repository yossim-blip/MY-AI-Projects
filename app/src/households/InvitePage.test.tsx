import { beforeEach, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const m = vi.hoisted(() => ({
  preview: vi.fn(), accept: vi.fn(), open: vi.fn(), retry: vi.fn(), signOut: vi.fn(),
  session: { status: "ready", uid: "dana", email: "dana@example.com", profile: { activeHouseholdId: "h1" } } as Record<string, unknown>,
}));
vi.mock("./householdsApi", () => ({ previewInvite: m.preview, acceptInvite: m.accept, switchHousehold: m.open }));
vi.mock("../session/SessionProvider", () => ({ useSession: () => ({ session: m.session, retrySetup: m.retry, signOut: m.signOut }) }));
import { initI18n, setLocale } from "../i18n";
import { InvitePage } from "./InvitePage";
import { readInvite } from "./pendingInvite";

const show = () => render(<MemoryRouter><InvitePage code="code" /></MemoryRouter>);
const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole("button", { name }));
beforeEach(async () => {
  localStorage.clear(); localStorage.setItem("shelvx.invite", "code");
  for (const f of [m.preview, m.accept, m.open, m.retry, m.signOut]) f.mockReset().mockResolvedValue(undefined);
  m.preview.mockResolvedValue({ status: "valid", householdName: "Cabin", inviterName: "Alice" });
  m.session = { status: "ready", uid: "dana", email: "dana@example.com", profile: { activeHouseholdId: "h1" } };
  await initI18n(); await setLocale("en");
});

test("names the household and the inviter; joining forgets the invitation", async () => {
  m.accept.mockResolvedValue({ status: "joined", householdId: "h2" });
  show();
  expect(await screen.findByText(/Alice invited you to Cabin/)).toBeInTheDocument();
  await press("Join the household");
  expect(m.accept).toHaveBeenCalledWith("code");
  expect(readInvite()).toBeNull();
  expect(m.retry).not.toHaveBeenCalled(); // the profile change brings a ready session to the new household
});
test("a person who was not on the beta list continues to setup after joining", async () => {
  m.session = { status: "not_invited", email: "a@b.c" };
  m.accept.mockResolvedValue({ status: "joined", householdId: "h2" });
  show();
  await press("Join the household");
  expect(m.retry).toHaveBeenCalledTimes(1);
});
test("a double press accepts once", async () => {
  m.accept.mockReturnValue(new Promise(() => {}));
  show();
  await userEvent.dblClick(await screen.findByRole("button", { name: "Join the household" }));
  expect(m.accept).toHaveBeenCalledTimes(1);
});
test.each([["invalid", /not valid/], ["expired", /expired/], ["used", /already used/]])("%s is explained, before and after pressing Join", async (status, text) => {
  m.preview.mockResolvedValueOnce({ status });
  const { unmount } = show();
  expect(await screen.findByRole("alert")).toHaveTextContent(text);
  unmount();
  m.accept.mockResolvedValue({ status });
  show();
  await press("Join the household");
  expect(await screen.findByRole("alert")).toHaveTextContent(text);
  await press("Continue");
  expect(readInvite()).toBeNull();
});
test("not now forgets the invitation and lets a new person on with the normal setup", async () => {
  m.session = { status: "not_invited", email: "a@b.c" };
  show();
  await press("Not now");
  expect(readInvite()).toBeNull();
  expect(m.retry).toHaveBeenCalledTimes(1);
  expect(m.accept).not.toHaveBeenCalled();
});
test("a member can open the household", async () => {
  m.preview.mockResolvedValue({ status: "already_member", householdId: "h2", householdName: "Cabin" });
  show();
  await press("Open Cabin");
  expect(m.open).toHaveBeenCalledWith("dana", "h2");
  await waitFor(() => expect(readInvite()).toBeNull());
});
test("without a connection the invitation is kept and can be tried again", async () => {
  m.preview.mockRejectedValueOnce(new Error("network"));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent("could not reach");
  expect(readInvite()).toBe("code");
  m.accept.mockRejectedValue(new Error("network"));
  await press("Try again");
  await press("Join the household");
  expect(await screen.findByRole("alert")).toHaveTextContent("could not reach");
  expect(readInvite()).toBe("code");
});
test("an email that is not verified yet goes to the verification page and keeps the invitation", async () => {
  m.session = { status: "invited", email: "a@b.c" };
  m.accept.mockResolvedValue({ status: "verify_email" });
  show();
  await press("Join the household");
  expect(m.retry).toHaveBeenCalledTimes(1);
  expect(readInvite()).toBe("code");
});
test("says which account will join, and lets another person sign in without losing the invitation", async () => {
  m.signOut.mockResolvedValueOnce("has_pending").mockResolvedValue("signed_out");
  show();
  expect(await screen.findByText(/dana@example\.com/)).toBeInTheDocument();
  await press("Use another account");
  expect(await screen.findByRole("alert")).toHaveTextContent("have not been sent");
  await press("Use another account");
  expect(m.signOut).toHaveBeenCalledTimes(2);
  expect(readInvite()).toBe("code");
});
