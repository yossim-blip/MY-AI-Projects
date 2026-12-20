import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const m = vi.hoisted(() => ({ cancel: vi.fn(), report: vi.fn(), retry: vi.fn(), signOut: vi.fn() }));
vi.mock("./accountApi", () => ({ cancelDeletion: m.cancel, sendReport: m.report }));
vi.mock("../session/SessionProvider", () => ({ useSession: () => ({ session: { status: "deletion_pending", email: "dana@example.com" }, retrySetup: m.retry, signOut: m.signOut }) }));
import { initI18n, setLocale } from "../i18n";
import { DeletionPendingPage } from "./DeletionPendingPage";
import { ErrorBoundary, resetReporter, watchErrors } from "./ErrorReporter";
import { ReportPage } from "./ReportPage";

beforeEach(async () => {
  for (const f of Object.values(m)) f.mockReset().mockResolvedValue(undefined);
  m.report.mockResolvedValue({ status: "received" });
  resetReporter();
  await initI18n(); await setLocale("en");
});
afterEach(() => vi.restoreAllMocks());

describe("waiting for deletion", () => {
  test("cancelling opens the app again", async () => {
    m.cancel.mockResolvedValue({ status: "cancelled" });
    render(<DeletionPendingPage />);
    expect(screen.getByText(/dana@example.com/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel and keep my account" }));
    expect(m.cancel).toHaveBeenCalledWith({ type: "account" });
    expect(m.retry).toHaveBeenCalled();
  });
  test("too late, or no connection, is explained", async () => {
    m.cancel.mockResolvedValueOnce({ status: "too_late" }).mockRejectedValueOnce(new Error("x"));
    render(<DeletionPendingPage />);
    const button = screen.getByRole("button", { name: "Cancel and keep my account" });
    await userEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("already approved");
    await userEvent.click(button);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("did not work"));
    expect(m.retry).not.toHaveBeenCalled();
  });
});

describe("reporting a problem", () => {
  const show = () => render(<MemoryRouter><ReportPage /></MemoryRouter>);
  test("sends the note and says so", async () => {
    show();
    const send = screen.getByRole("button", { name: "Send report" });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText("What happened?"), "It froze");
    await userEvent.click(send);
    expect(m.report).toHaveBeenCalledWith("user", "It froze");
    expect(await screen.findByRole("status")).toHaveTextContent("Thank you");
  });
  test("keeps the text when it was not sent", async () => {
    m.report.mockRejectedValueOnce(new Error("x"));
    show();
    await userEvent.type(screen.getByLabelText("What happened?"), "It froze");
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not sent");
    expect(screen.getByLabelText("What happened?")).toHaveValue("It froze");
  });
});

describe("automatic reports", () => {
  const raise = (error: unknown) => window.dispatchEvent(new ErrorEvent("error", { error }));
  test("hold the kind of error only, once per kind, and at most five in a session", () => {
    const stop = watchErrors();
    raise(new TypeError("Grandma's ring")); raise(new TypeError("Grandma's watch"));
    expect(m.report.mock.calls).toEqual([["TypeError"]]);
    for (let i = 0; i < 10; i++) raise({ code: `odd/${i}` });
    expect(m.report).toHaveBeenCalledTimes(5);
    stop();
    resetReporter();
    const handled = () => {}; // without any listener the test runner counts it as its own failure
    window.addEventListener("error", handled);
    raise(new RangeError("after stop"));
    window.removeEventListener("error", handled);
    expect(m.report).toHaveBeenCalledTimes(5);
  });
  test("a lost connection is not a fault", () => {
    const stop = watchErrors();
    for (const code of ["unavailable", "auth/network-request-failed", "functions/unavailable", "storage/retry-limit-exceeded"]) raise({ code });
    raise(new DOMException("x", "AbortError"));
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    raise(new TypeError("Failed to fetch"));
    expect(m.report).not.toHaveBeenCalled();
    stop();
  });
  test("a screen that crashes shows a way out and is reported", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Broken = () => { throw new TypeError("Grandma's ring"); };
    render(<ErrorBoundary><Broken /></ErrorBoundary>);
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.queryByText(/Grandma/)).not.toBeInTheDocument();
    expect(m.report).toHaveBeenCalledWith("TypeError");
  });
});
