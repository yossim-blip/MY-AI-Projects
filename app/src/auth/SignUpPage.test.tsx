import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const fb = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("../firebase", () => ({ auth: {}, db: {}, functions: {} }));
vi.mock("firebase/auth", () => ({
  createUserWithEmailAndPassword: fb.create,
  updateProfile: vi.fn().mockResolvedValue(undefined),
  sendEmailVerification: vi.fn().mockResolvedValue(undefined),
  signInWithPopup: vi.fn(),
  GoogleAuthProvider: class {},
}));
vi.mock("../session/bootstrapClient", () => ({ setPendingDisplayName: vi.fn() }));

import { initI18n } from "../i18n";
import { SignUpPage } from "./SignUpPage";

beforeEach(async () => {
  localStorage.clear();
  fb.create.mockReset();
  await initI18n();
});

function fill() {
  render(<MemoryRouter><SignUpPage /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dana" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "dana@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret123" } });
  return screen.getByRole("button", { name: "Create account" }).closest("form")!;
}

test("submitting twice quickly calls createUserWithEmailAndPassword once", () => {
  fb.create.mockReturnValue(new Promise(() => {}));
  const form = fill();
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(fb.create).toHaveBeenCalledTimes(1);
});

test("email-already-in-use shows a translated alert, never a raw code", async () => {
  fb.create.mockRejectedValue({ code: "auth/email-already-in-use" });
  fireEvent.submit(fill());
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("already");
  expect(document.body.textContent).not.toContain("auth/");
});
