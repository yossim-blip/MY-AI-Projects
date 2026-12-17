import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MemberRow } from "./householdsApi";

const m = vi.hoisted(() => ({
  uid: "dana", waiting: false, cancel: vi.fn(), emit: (_m: unknown) => {}, remove: vi.fn(), transfer: vi.fn(), leave: vi.fn(), create: vi.fn(), list: vi.fn(), revoke: vi.fn(),
}));
vi.mock("./householdsApi", () => ({
  watchMembers: (_h: string, cb: (x: unknown) => void) => { m.emit = cb; return () => {}; },
  removeMember: m.remove, transferOwnership: m.transfer, leaveHousehold: m.leave, createInvite: m.create, listInvites: m.list, revokeInvite: m.revoke,
}));
vi.mock("../account/accountApi", () => ({ cancelDeletion: m.cancel }));
vi.mock("../session/SessionProvider", () => ({
  useSession: () => ({ session: { status: "ready", uid: m.uid, profile: { activeHouseholdId: "h1" }, household: { name: "Cabin", ownerUid: "dana", ...(m.waiting ? { deletionRequestedAt: {} } : {}) } } }),
}));
import { MemoryRouter } from "react-router-dom";
import { initI18n, setLocale } from "../i18n";
import { HouseholdPage } from "./HouseholdPage";

const row = (uid: string, name: string) => ({ uid, displayName: name, role: uid === "dana" ? "owner" : "member" }) as MemberRow;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
async function show(uid = "dana", members = [row("dana", "Dana"), row("bob", "Bob")]) {
  m.uid = uid;
  render(<MemoryRouter><HouseholdPage /></MemoryRouter>);
  await act(async () => m.emit(members));
}
beforeEach(async () => {
  m.waiting = false; m.cancel.mockReset();
  for (const f of [m.remove, m.transfer, m.leave, m.create, m.list, m.revoke]) f.mockReset().mockResolvedValue(undefined);
  m.list.mockResolvedValue([]);
  await initI18n(); await setLocale("en");
});
afterEach(() => vi.restoreAllMocks());

test("the owner removes a member only after confirming", async () => {
  await show();
  await userEvent.click(button("Remove Bob"));
  expect(m.remove).not.toHaveBeenCalled();
  const ask = screen.getByRole("group", { name: /Remove Bob\?/ });
  expect(within(ask).getByRole("button", { name: "Cancel" })).toHaveFocus();
  await userEvent.click(within(ask).getByRole("button", { name: "Remove" }));
  expect(m.remove).toHaveBeenCalledWith("h1", "bob");
  expect(await screen.findByRole("status")).toHaveTextContent("Bob was removed.");
});
test("cancelling a confirmation does nothing", async () => {
  await show();
  await userEvent.click(button("Make Bob the owner"));
  await userEvent.click(button("Cancel"));
  expect(m.transfer).not.toHaveBeenCalled();
  expect(button("Make Bob the owner")).toBeInTheDocument();
});
test("handing over reports success, or that the member is already gone", async () => {
  m.transfer.mockResolvedValueOnce({ status: "transferred" }).mockResolvedValueOnce({ status: "not_member" });
  await show();
  for (const text of ["Bob is now the owner.", /changed in the meantime/]) {
    await userEvent.click(button("Make Bob the owner"));
    await userEvent.click(button("Make owner"));
    expect(await screen.findByText(text)).toBeInTheDocument();
  }
});
test("someone who is no longer the owner is told so", async () => {
  m.remove.mockRejectedValue({ code: "functions/permission-denied" });
  await show();
  await userEvent.click(button("Remove Bob"));
  await userEvent.click(button("Remove"));
  expect(await screen.findByRole("alert")).toHaveTextContent("changed in the meantime");
});
test("the owner has no controls on their own row and is told to hand over before leaving", async () => {
  await show();
  expect(screen.queryByRole("button", { name: /Remove Dana/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Leave this household" })).not.toBeInTheDocument();
  expect(screen.getByText(/first make another member the owner/)).toBeInTheDocument();
});
test("a member can only leave, after confirming", async () => {
  m.leave.mockResolvedValue({ status: "left" });
  await show("bob");
  expect(screen.getAllByRole("button")).toHaveLength(1);
  expect(m.list).not.toHaveBeenCalled();
  await userEvent.click(button("Leave this household"));
  expect(m.leave).not.toHaveBeenCalled();
  await userEvent.click(button("Leave this household"));
  expect(m.leave).toHaveBeenCalledWith("h1");
  expect(await screen.findByRole("status")).toHaveTextContent("Leaving");
});
test("leaving waits for unsynced changes", async () => {
  m.leave.mockRejectedValue(new Error("pending writes"));
  await show("bob");
  await userEvent.click(button("Leave this household"));
  await userEvent.click(button("Leave this household"));
  expect(await screen.findByRole("alert")).toHaveTextContent("have not been sent");
});
test("offline everything is disabled, with the reason", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await show();
  expect(screen.getByText(/Connect to the internet/)).toBeInTheDocument();
  for (const b of screen.getAllByRole("button")) expect(b).toBeDisabled();
});
test("a created link is shown with Copy, and cancelling it removes it", async () => {
  const token = "T".repeat(43);
  m.create.mockResolvedValue({ status: "created", id: "i1", token, expiresAtMs: 1 });
  m.list.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "i1", createdAtMs: 0, expiresAtMs: 1 }]).mockResolvedValue([]);
  const user = userEvent.setup();
  await show();
  await user.click(button("Create an invitation link"));
  const link = `${window.location.origin}/invite#${token}`;
  expect(await screen.findByLabelText("Invitation link")).toHaveValue(link);
  await user.click(button("Copy link"));
  expect(await navigator.clipboard.readText()).toBe(link);
  expect(await screen.findByText("Link copied.")).toBeInTheDocument();
  await user.click(button(/Cancel the invitation created/));
  expect(m.revoke).toHaveBeenCalledWith("h1", "i1");
  expect(screen.queryByLabelText("Invitation link")).not.toBeInTheDocument();
});
test("ten waiting invitations are explained", async () => {
  m.create.mockResolvedValue({ status: "too_many" });
  await show();
  await userEvent.click(button("Create an invitation link"));
  expect(await screen.findByRole("alert")).toHaveTextContent("10 invitations");
});

test("only the owner can ask to delete the household", async () => {
  await show();
  expect(screen.getByRole("link", { name: "Delete household" })).toHaveAttribute("href", "/delete-household");
});
test("a waiting deletion is shown to everyone and cancelled by the owner", async () => {
  m.waiting = true;
  m.cancel.mockResolvedValue({ status: "cancelled" });
  await show();
  expect(screen.getByText(/waiting for approval/)).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Delete household" })).not.toBeInTheDocument();
  await userEvent.click(button("Cancel the request"));
  expect(m.cancel).toHaveBeenCalledWith({ type: "household", householdId: "h1" });
  expect(await screen.findByText("The request was cancelled.")).toBeInTheDocument();
});
test("a member sees the waiting deletion without a way to cancel it", async () => {
  m.waiting = true;
  await show("bob");
  expect(screen.getByText(/waiting for approval/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cancel the request" })).not.toBeInTheDocument();
});
