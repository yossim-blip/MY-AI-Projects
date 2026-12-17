import { beforeEach, expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const m = vi.hoisted(() => ({ call: vi.fn(), answers: {} as Record<string, unknown> }));
vi.mock("./adminApi", () => ({ adminCall: m.call }));
import { initI18n, setLocale } from "../i18n";
import AdminPage from "./AdminPage";

const DAY = 86_400_000;
const row = { uid: "u1", email: "dana@example.com", disabled: false, createdAtMs: 1, lastSignInAtMs: null };
const detail = { ...row, emailVerified: false, admin: false, suspended: false, deletionRequested: false, households: 2, items: 31, bytes: 2_500_000 };
const show = (path: string) => render(<MemoryRouter initialEntries={[`/admin/${path}`]}><Routes><Route path="/admin/*" element={<AdminPage />} /></Routes></MemoryRouter>);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const calls = (action: string) => m.call.mock.calls.filter((c) => c[0] === action).map((c) => c[1]);

beforeEach(async () => {
  m.answers = {
    overview: { users: 3, households: 4, savings: false, storage: { bytes: 5_000_000, files: 12, measuredAtMs: DAY } }, audit: [],
    users: { users: [row], more: false }, user: detail, allowlist: [], deletions: [], failures: { reports: [], messages: [], run: null },
  };
  m.call.mockReset().mockImplementation(async (action: string) => {
    const a = m.answers[action];
    if (a instanceof Error) throw a;
    return a ?? { status: "done" };
  });
  await initI18n(); await setLocale("en");
});

test("a user is found, and suspended only after confirming", async () => {
  show("users");
  await userEvent.type(screen.getByLabelText("Email or user ID"), "dana");
  await userEvent.click(button("Search"));
  expect(calls("users")).toEqual([{ query: "dana" }]);
  await userEvent.click(await screen.findByRole("button", { name: "dana@example.com" }));
  expect(await screen.findByText("31")).toBeInTheDocument();
  expect(screen.getByText("2.5 MB")).toBeInTheDocument();
  await userEvent.click(button("Suspend"));
  expect(calls("suspend")).toEqual([]);
  const ask = screen.getByRole("group", { name: /Suspend dana@example.com\?/ });
  expect(within(ask).getByRole("button", { name: "Cancel" })).toHaveFocus();
  m.answers.user = { ...detail, suspended: true };
  await userEvent.click(within(ask).getByRole("button", { name: "Confirm" }));
  expect(calls("suspend")).toEqual([{ uid: "u1" }]);
  expect(await screen.findByRole("status")).toHaveTextContent("Done.");
  expect(button("Release")).toBeInTheDocument();
});
test("an answer that is not a success is explained", async () => {
  m.answers.sendReset = { status: "no_password" };
  show("users");
  await userEvent.click(button("Search"));
  await userEvent.click(await screen.findByRole("button", { name: "dana@example.com" }));
  await userEvent.click(await screen.findByRole("button", { name: "Send password reset" }));
  expect(await screen.findByRole("status")).toHaveTextContent("signs in with Google");
});
test("addresses are added to and removed from the beta list", async () => {
  m.answers.allowlist = [{ id: "hash", email: "old@example.com", addedAtMs: 1 }];
  show("beta");
  await screen.findByText("old@example.com");
  await userEvent.type(screen.getByLabelText("Email"), "not-an-address");
  await userEvent.click(button("Add"));
  expect(screen.getByRole("alert")).toHaveTextContent("valid email");
  await userEvent.clear(screen.getByLabelText("Email"));
  await userEvent.type(screen.getByLabelText("Email"), "new@example.com");
  await userEvent.click(button("Add"));
  expect(calls("allow")).toEqual([{ email: "new@example.com" }]);
  expect(calls("allowlist")).toHaveLength(2);
  await userEvent.click(button("Remove old@example.com"));
  await userEvent.click(button("Confirm"));
  expect(calls("disallow")).toEqual([{ id: "hash" }]);
});
test("a deletion shows its extent and deadline and is approved only after confirming", async () => {
  m.answers.deletions = [{ id: "account_u1", type: "account", status: "pending", requestedBy: "u1", email: "dana@example.com", requestedAtMs: Date.UTC(2026, 0, 1, 12), members: 0, items: 7, problem: null }];
  m.answers.approve = { status: "completed" };
  show("deletions");
  expect(await screen.findByText(/items 7, members 0/)).toBeInTheDocument();
  expect(screen.getByText(/Handle by Jan 31, 2026/)).toBeInTheDocument();
  await userEvent.click(button("Approve deletion"));
  expect(calls("approve")).toEqual([]);
  await userEvent.click(button("Confirm"));
  expect(calls("approve")).toEqual([{ id: "account_u1" }]);
  expect(await screen.findByText("Deleted.")).toBeInTheDocument();
});
test("a deletion that stopped halfway shows why and can be tried again", async () => {
  m.answers.deletions = [{ id: "account_u1", type: "account", status: "approved", requestedBy: "u1", email: null, requestedAtMs: 1, members: 0, items: 7, problem: "storage/unknown" }];
  show("deletions");
  expect(await screen.findByText(/storage\/unknown/)).toBeInTheDocument();
  await userEvent.click(button("Try again"));
  expect(calls("approve")).toEqual([{ id: "account_u1" }]);
});
test("reports are closed, and failed messages sent again", async () => {
  m.answers.failures = {
    reports: [{ id: "r1", uid: "u1", code: "user", screen: "/items", appVersion: "0.1.0", device: "Phone", note: "It froze", createdAtMs: 1 }],
    messages: [{ id: "m1", uid: "u1", channel: "email", code: "interrupted", createdAtMs: 1 }], run: { lastRunAtMs: 1, queued: 0, errors: 0, sent: 5, failed: 1 },
  };
  m.answers.retry = { status: "sent" };
  show("failures");
  expect(await screen.findByText("It froze")).toBeInTheDocument();
  expect(screen.getByText(/sent 5, failed 1/)).toBeInTheDocument();
  expect(screen.getByText("May have been sent already")).toBeInTheDocument();
  await userEvent.click(button("Close report"));
  expect(calls("resolve")).toEqual([{ id: "r1" }]);
  await userEvent.click(button("Send again"));
  expect(calls("retry")).toEqual([{ id: "m1" }]);
});
test("savings mode is turned on after confirming", async () => {
  show("system");
  expect(await screen.findByText(/5 MB in 12 files/)).toBeInTheDocument();
  await userEvent.click(button("Turn on savings mode"));
  await userEvent.click(button("Confirm"));
  expect(calls("setSavings")).toEqual([{ on: true }]);
  expect(calls("overview")).toHaveLength(2);
});
test("a screen that does not load can be tried again", async () => {
  m.answers.overview = new Error("x");
  show("system");
  expect(await screen.findByRole("alert")).toHaveTextContent("did not work");
  m.answers.overview = { users: 3, households: 4, savings: true, storage: null };
  await userEvent.click(button("Try again"));
  expect(await screen.findByText("Not measured yet.")).toBeInTheDocument();
});
