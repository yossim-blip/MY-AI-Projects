import { beforeEach, expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { fake, item, loc, resetFake } from "../test/fakeInventory";

vi.mock("../inventory/InventoryProvider", async () => (await import("../test/fakeInventory")).providerMock());
const m = vi.hoisted(() => ({ homes: [{ id: "h1", name: "Mine" }], switchHousehold: vi.fn(async () => {}) }));
vi.mock("../households/HouseholdsProvider", () => ({ useHouseholds: () => m.homes }));
vi.mock("../households/householdsApi", () => ({ switchHousehold: m.switchHousehold }));
import { initI18n, setLocale } from "../i18n";
import { WarrantyPage } from "./WarrantyPage";

const show = (url = "/warranty") => render(<MemoryRouter initialEntries={[url]}><WarrantyPage /></MemoryRouter>);
const rows = (name: string) => within(screen.getByRole("list", { name })).getAllByRole("listitem");
beforeEach(async () => { resetFake(); fake.locations = [loc("l1", "Shed")]; localStorage.clear(); await initI18n(); await setLocale("en"); });

test("soon is nearest first and ended is latest first, with the days; far and undated items are absent", () => {
  const d = (id: string, warrantyExpiresOn: string | null) => item(id, { warrantyExpiresOn });
  fake.items = [d("far", "2027-06-01"), d("none", null), d("in30", "2027-01-16"), d("today", "2026-12-17"), d("in1", "2026-12-18"), d("old", "2026-12-07"), d("yesterday", "2026-12-16")];
  show();
  const soon = rows("Ending soon").map((r) => r.textContent);
  expect(soon).toHaveLength(3);
  expect(soon[0]).toMatch(/Item today.*Today is the last day/);
  expect(soon[1]).toMatch(/Item in1.*1 day left/);
  expect(soon[2]).toMatch(/Item in30.*Until Jan 16, 2027.*30 days left/);
  const ended = rows("Ended").map((r) => r.textContent);
  expect(ended[0]).toMatch(/Item yesterday.*Ended yesterday/);
  expect(ended[1]).toMatch(/Item old.*Ended 10 days ago/);
  expect(screen.getByRole("link", { name: /Item today/ })).toHaveAttribute("href", "/items/today");
  expect(soon[0]).toContain("Shed");
});
test("an alert about another household offers to open it", async () => {
  m.homes = [{ id: "h1", name: "Mine" }, { id: "h2", name: "Parents" }];
  const { unmount } = show("/warranty?home=h2");
  expect(screen.getByText("This alert is about another household: Parents")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Open it" }));
  expect(m.switchHousehold).toHaveBeenCalledWith("u1", "h2");
  m.switchHousehold.mockRejectedValueOnce(new Error("x"));
  await userEvent.click(screen.getByRole("button", { name: "Open it" }));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  unmount();
  for (const url of ["/warranty?home=h1", "/warranty?home=left", "/warranty"]) {
    const r = show(url);
    expect(screen.queryByRole("button", { name: "Open it" })).not.toBeInTheDocument();
    r.unmount();
  }
});
test("two days have their own word", async () => {
  fake.items = [item("a", { warrantyExpiresOn: "2026-12-19" }), item("b", { warrantyExpiresOn: "2026-12-15" })];
  await setLocale("he");
  show();
  expect(screen.getByText("נותרו יומיים")).toBeInTheDocument();
  expect(screen.getByText("הסתיימה לפני יומיים")).toBeInTheDocument();
});
test("without dated items an explanation is shown; with only far ones, that nothing ends soon", () => {
  fake.items = [item("a")];
  const { unmount } = show();
  expect(screen.getByRole("heading", { name: "No warranties tracked" })).toBeInTheDocument();
  unmount();
  fake.items = [item("a", { warrantyExpiresOn: "2028-01-01" })];
  show();
  expect(screen.getByText("Nothing ends in the next 30 days.")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Ended" })).not.toBeInTheDocument();
});
test("a long list opens in parts", async () => {
  fake.items = Array.from({ length: 130 }, (_, n) => item(`i${n}`, { warrantyExpiresOn: "2020-01-01" }));
  show();
  expect(rows("Ended")).toHaveLength(100);
  await userEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(rows("Ended")).toHaveLength(130);
});
