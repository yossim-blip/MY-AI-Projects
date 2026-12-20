import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const m = vi.hoisted(() => ({ password: true, reauth: vi.fn(), request: vi.fn(), restart: vi.fn(), order: [] as string[] }));
vi.mock("./accountApi", () => ({ hasPassword: () => m.password, reauthenticate: m.reauth, requestDeletion: m.request }));
vi.mock("../inventory/bootWipe", () => ({ restartAndWipe: m.restart }));
vi.mock("../session/SessionProvider", () => ({
  useSession: () => ({ session: { status: "ready", uid: "u1", profile: { activeHouseholdId: "h1" }, household: { name: "Cabin", ownerUid: "u1" } } }),
}));
import { initI18n, setLocale } from "../i18n";
import { DeletePage } from "./DeletePage";

const show = (type: "account" | "household") => render(
  <MemoryRouter initialEntries={["/d"]}><Routes><Route path="/d" element={<DeletePage type={type} />} /><Route path="/household" element={<p>household page</p>} /></Routes></MemoryRouter>);
beforeEach(async () => {
  m.password = true; m.order.length = 0; m.restart.mockReset();
  m.reauth.mockReset().mockImplementation(async () => { m.order.push("reauth"); });
  m.request.mockReset().mockImplementation(async () => { m.order.push("request"); return { status: "requested" }; });
  await initI18n(); await setLocale("en");
});
afterEach(() => vi.restoreAllMocks());

test("an account deletion signs in again first, then clears the device", async () => {
  show("account");
  await userEvent.type(screen.getByLabelText(/Password/), "secret-1");
  await userEvent.click(screen.getByRole("button", { name: "Ask to delete my account" }));
  expect(m.reauth).toHaveBeenCalledWith("secret-1");
  expect(m.order).toEqual(["reauth", "request"]);
  expect(m.request).toHaveBeenCalledWith({ type: "account" });
  expect(m.restart).toHaveBeenCalled();
});
test("a wrong password asks for nothing", async () => {
  m.reauth.mockRejectedValue({ code: "auth/invalid-credential" });
  show("account");
  await userEvent.type(screen.getByLabelText(/Password/), "nope");
  await userEvent.click(screen.getByRole("button", { name: "Ask to delete my account" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("incorrect");
  expect(m.request).not.toHaveBeenCalled();
});
test("an account without a password confirms with Google", async () => {
  m.password = false;
  show("account");
  expect(screen.queryByLabelText(/Password/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Confirm with Google" }));
  expect(m.reauth).toHaveBeenCalledWith(null);
  expect(m.request).toHaveBeenCalled();
});
test("an owner of a shared household is sent to hand it over", async () => {
  m.request.mockResolvedValue({ status: "must_transfer" });
  show("account");
  await userEvent.type(screen.getByLabelText(/Password/), "secret-1");
  await userEvent.click(screen.getByRole("button", { name: "Ask to delete my account" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Hand it over/);
  expect(screen.getByRole("link", { name: "Household and members" })).toHaveAttribute("href", "/household");
  expect(m.restart).not.toHaveBeenCalled();
});
test("a household deletion names the household and keeps the device as it is", async () => {
  show("household");
  expect(screen.getByText(/The household Cabin will be deleted/)).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText(/Password/), "secret-1");
  await userEvent.click(screen.getByRole("button", { name: "Ask to delete the household" }));
  expect(m.request).toHaveBeenCalledWith({ type: "household", householdId: "h1" });
  expect(await screen.findByText("household page")).toBeInTheDocument();
  expect(m.restart).not.toHaveBeenCalled();
});
test("offline nothing can be sent", () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  show("account");
  expect(screen.getByRole("button", { name: "Ask to delete my account" })).toBeDisabled();
  expect(screen.getByText("This needs an internet connection.")).toBeInTheDocument();
});
