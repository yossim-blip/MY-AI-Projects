import { beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const s = vi.hoisted(() => ({ online: true, pendingCount: 0, writeError: null as string | null, clear: vi.fn() }));
vi.mock("./useOnline", () => ({ useOnline: () => s.online }));
vi.mock("../inventory/InventoryProvider", () => ({
  useInventory: () => ({ pendingCount: s.pendingCount, writeError: s.writeError }),
  useClearWriteError: () => s.clear,
}));
vi.mock("../firebase", () => ({ db: {}, functions: {} }));

import { initI18n } from "../i18n";
import { SyncStatus } from "./SyncStatus";

beforeEach(async () => {
  localStorage.clear();
  Object.assign(s, { online: true, pendingCount: 0, writeError: null });
  s.clear.mockReset();
  await initI18n();
});

describe("SyncStatus", () => {
  test("synced and online: nothing is shown", () => {
    const { container } = render(<SyncStatus />);
    expect(container).toBeEmptyDOMElement();
  });
  test("offline: says changes are saved on this device", () => {
    s.online = false;
    render(<SyncStatus />);
    expect(screen.getByRole("status")).toHaveTextContent("Offline. Changes are saved on this device.");
  });
  test("2 pending: says 2 changes are waiting to sync; 1 is singular", () => {
    s.pendingCount = 2;
    const { unmount } = render(<SyncStatus />);
    expect(screen.getByRole("status")).toHaveTextContent("2 changes waiting to sync");
    unmount();
    s.pendingCount = 1;
    render(<SyncStatus />);
    expect(screen.getByRole("status")).toHaveTextContent("1 change waiting to sync");
  });
  test("offline with pending changes shows both messages", () => {
    s.online = false; s.pendingCount = 3;
    render(<SyncStatus />);
    expect(screen.getByRole("status")).toHaveTextContent(/Offline.*3 changes waiting to sync/);
  });
  test.each([
    ["permission-denied", /not allowed/],
    ["not-found", /no longer exists/],
    ["internal", /could not be saved\.Dismiss/],
    ["file-network", /connection was lost/],
    ["file-notAdded", /already has 5 documents/],
    ["file-unknown", /file could not be uploaded/],
  ])("a rejected write (%s) shows a translated alert, never raw Firebase text, and it can be dismissed", async (code, text) => {
    s.writeError = code;
    render(<SyncStatus />);
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.getByRole("alert")).not.toHaveTextContent(code);
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(s.clear).toHaveBeenCalledTimes(1);
  });
});
