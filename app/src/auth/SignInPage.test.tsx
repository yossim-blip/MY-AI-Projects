import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const fb = vi.hoisted(() => ({ signIn: vi.fn(), popup: vi.fn() }));
vi.mock("../firebase", () => ({ auth: {}, db: {}, functions: {} }));
vi.mock("firebase/auth", () => ({ signInWithEmailAndPassword: fb.signIn, signInWithPopup: fb.popup, GoogleAuthProvider: class {} }));

import { initI18n } from "../i18n";
import { SignInPage } from "./SignInPage";

beforeEach(async () => {
  localStorage.clear();
  fb.signIn.mockReset(); fb.popup.mockReset();
  await initI18n();
});
const open = () => render(<MemoryRouter><SignInPage /></MemoryRouter>);

test("a wrong password marks both fields invalid and ties them to the alert", async () => {
  fb.signIn.mockRejectedValue({ code: "auth/invalid-credential" });
  open();
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
  fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);
  const alert = await screen.findByRole("alert");
  for (const label of ["Email", "Password"]) {
    expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(label)).toHaveAttribute("aria-describedby", alert.id);
  }
});

test("typing clears the invalid marks", async () => {
  fb.signIn.mockRejectedValue({ code: "auth/invalid-credential" });
  open();
  fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);
  await screen.findByRole("alert");
  await userEvent.type(screen.getByLabelText("Email"), "a");
  expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
});

test("double-clicking Continue with Google opens one popup", async () => {
  fb.popup.mockReturnValue(new Promise(() => {}));
  open();
  await userEvent.dblClick(screen.getByRole("button", { name: /Google/ }));
  expect(fb.popup).toHaveBeenCalledTimes(1);
});

test("Google can be tried again after the popup was cancelled", async () => {
  fb.popup.mockRejectedValueOnce({ code: "auth/popup-closed-by-user" }).mockReturnValue(new Promise(() => {}));
  open();
  await userEvent.click(screen.getByRole("button", { name: /Google/ }));
  await screen.findByRole("alert");
  await userEvent.click(screen.getByRole("button", { name: /Google/ }));
  expect(fb.popup).toHaveBeenCalledTimes(2);
});
