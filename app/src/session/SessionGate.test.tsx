import { beforeEach, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { User } from "firebase/auth";

const authState = vi.hoisted(() => ({ cb: null as null | ((u: unknown) => void), signOut: vi.fn() }));
vi.mock("../firebase", () => ({ auth: {}, db: {}, functions: {} }));
vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => void) => { authState.cb = cb; return () => {}; },
  signOut: authState.signOut,
}));
const setup = vi.hoisted(() => ({ runSetup: vi.fn() }));
vi.mock("./bootstrapClient", () => ({ runSetup: setup.runSetup, refreshAuth: async () => {}, watchReady: () => () => {} }));

import { initI18n } from "../i18n";
import { SignInPage } from "../auth/SignInPage";
import { SessionProvider } from "./SessionProvider";
import { SessionGate } from "./SessionGate";

const user = { uid: "dana", email: "dana@example.com", emailVerified: true } as User;
const readyOutcome = {
  status: "ready",
  profile: { displayName: "Dana", locale: "en", activeHouseholdId: "h1" },
  household: { name: "My home", ownerUid: "dana" },
};

function renderGate() {
  return render(
    <MemoryRouter>
      <SessionProvider>
        <SessionGate signedOut={<SignInPage />}><p>app content</p></SessionGate>
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  localStorage.clear();
  setup.runSetup.mockReset();
  authState.signOut.mockReset();
  await initI18n();
});

test("signed out shows the sign-in heading and no children", async () => {
  renderGate();
  authState.cb!(null);
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  expect(screen.queryByText("app content")).not.toBeInTheDocument();
});

test("not invited shows the email and a sign-out button", async () => {
  setup.runSetup.mockResolvedValue({ status: "not_invited" });
  renderGate();
  authState.cb!(user);
  expect(await screen.findByText(/dana@example\.com/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(authState.signOut).toHaveBeenCalledTimes(1);
});

test("unverified email shows the verify page; continue re-runs setup", async () => {
  setup.runSetup.mockResolvedValueOnce({ status: "verify_email" }).mockResolvedValueOnce(readyOutcome);
  renderGate();
  authState.cb!(user);
  expect(await screen.findByRole("heading", { name: "Verify your email" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "I verified, continue" }));
  expect(await screen.findByText("app content")).toBeInTheDocument();
});

test("continuing while still unverified explains why nothing changed", async () => {
  setup.runSetup.mockResolvedValue({ status: "verify_email" });
  renderGate();
  authState.cb!(user);
  const button = await screen.findByRole("button", { name: "I verified, continue" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await userEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("not verified yet");
});

test("setup failure shows retry; retry that succeeds shows the children", async () => {
  setup.runSetup.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(readyOutcome);
  renderGate();
  authState.cb!(user);
  await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByText("app content")).toBeInTheDocument();
  expect(setup.runSetup).toHaveBeenCalledTimes(2);
});

test.each(["ready", "invited", "not_invited"])("a waiting invitation comes first when the session is %s", async (status) => {
  localStorage.setItem("shelvx.invite", "code");
  setup.runSetup.mockResolvedValue(status === "ready" ? readyOutcome : { status });
  renderGate();
  authState.cb!(user);
  expect(await screen.findByRole("heading", { name: "Invitation to a shared household" })).toBeInTheDocument();
  expect(screen.queryByText("app content")).not.toBeInTheDocument();
});
test("signed out with a waiting invitation, the sign-in page says why", async () => {
  localStorage.setItem("shelvx.invite", "code");
  renderGate();
  authState.cb!(null);
  expect(await screen.findByText(/invited to a shared household/)).toBeInTheDocument();
});
test("an invitation handled in another tab does not leave this one loading", async () => {
  localStorage.setItem("shelvx.invite", "code");
  setup.runSetup.mockResolvedValueOnce({ status: "invited" }).mockResolvedValue(readyOutcome);
  renderGate();
  authState.cb!(user);
  await screen.findByRole("heading", { name: "Invitation to a shared household" });
  localStorage.removeItem("shelvx.invite");
  window.dispatchEvent(new StorageEvent("storage", { key: "shelvx.invite" }));
  expect(await screen.findByText("app content")).toBeInTheDocument();
});
