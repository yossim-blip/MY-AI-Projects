import { beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("../inventory/InventoryProvider", async () => (await import("../test/fakeInventory")).providerMock());
vi.mock("../inventory/inventoryApi", async () => (await import("../test/fakeInventory")).api);
vi.mock("../firebase", () => ({ db: {}, functions: {} }));

import { api, fake, item, loc, resetFake } from "../test/fakeInventory";
import { initI18n } from "../i18n";
import { ItemPage } from "./ItemPage";
import { ItemsPage } from "./ItemsPage";
import { TrashPage } from "./TrashPage";

function renderAt(path: string, state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[state ? { pathname: path, state } : path]}>
      <Routes>
        <Route path="/items" element={<ItemsPage />} />
        <Route path="/items/:id" element={<ItemPage />} />
        <Route path="/trash" element={<TrashPage />} />
      </Routes>
    </MemoryRouter>,
  );
}
const user = () => userEvent.setup();
const list = () => screen.queryByRole("list", { name: "Items" });
const names = () => (list() ? within(list()!).getAllByRole("listitem").map((li) => li.textContent ?? "") : []);

beforeEach(async () => {
  localStorage.clear();
  resetFake();
  fake.locations = [loc("g", "Garage"), loc("s", "Shed")];
  await initI18n();
});

describe("ItemsPage", () => {
  test("each row shows the icon of its category", () => {
    fake.items = [item("1", { name: "Drill", category: "tools", locationId: "g" }), item("2", { name: "TV", category: "electronics", locationId: "g" })];
    renderAt("/items");
    const rows = within(list()!).getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector("[data-icon]")?.getAttribute("data-icon"))).toEqual(expect.arrayContaining(["tools", "electronics"]));
  });

  test('typing "bosch מקדחה" shows only the matching item', async () => {
    fake.items = [item("1", { name: "מַקְדֵּחָה", brand: "Bosch", locationId: "g" }), item("2", { name: "Hammer", locationId: "g" })];
    renderAt("/items");
    await user().type(screen.getByLabelText("Search items"), "bosch מקדחה");
    expect(names()).toHaveLength(1);
    expect(names()[0]).toContain("מַקְדֵּחָה");
  });

  test("the search lives in the URL, so a link restores it", () => {
    fake.items = [item("1", { name: "Drill" }), item("2", { name: "Hammer" })];
    renderAt("/items?q=ham");
    expect(screen.getByLabelText("Search items")).toHaveValue("ham");
    expect(names()).toHaveLength(1);
  });

  test("no match shows no results with a clear-filters button that restores the list", async () => {
    fake.items = [item("1", { name: "Drill" })];
    renderAt("/items");
    await user().type(screen.getByLabelText("Search items"), "zzzz");
    expect(screen.getByText("No results")).toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: "Clear filters" }));
    expect(names()).toHaveLength(1);
  });

  test("no items at all: an empty state with an add button", () => {
    renderAt("/items");
    expect(screen.getByText("No items yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add item" })).toHaveAttribute("href", "/items/new");
  });

  test("location, category and warranty filters combine and active filters show as a count", async () => {
    fake.items = [
      item("1", { name: "A", locationId: "g", category: "tools", warrantyExpiresOn: "2026-12-20" }),
      item("2", { name: "B", locationId: "g", category: "home", warrantyExpiresOn: "2026-12-20" }),
      item("3", { name: "C", locationId: "s", category: "tools", warrantyExpiresOn: "2026-12-20" }),
      item("4", { name: "D", locationId: "g", category: "tools", warrantyExpiresOn: "2020-01-01" }),
      item("5", { name: "E", locationId: "nowhere", category: "tools" }),
    ];
    renderAt("/items");
    expect(screen.getByText("Filters")).toBeInTheDocument();
    await user().click(screen.getByText("Filters"));
    await user().selectOptions(screen.getByLabelText("Location"), "g");
    await user().selectOptions(screen.getByLabelText("Category"), "tools");
    expect(screen.getByText("Filters (2)")).toBeInTheDocument();
    expect(names().map((n) => n[0]).sort()).toEqual(["A", "D"]);
    await user().selectOptions(screen.getByLabelText("Warranty"), "expiring_soon");
    expect(screen.getByText("Filters (3)")).toBeInTheDocument();
    expect(names().map((n) => n[0])).toEqual(["A"]);
    await user().selectOptions(screen.getByLabelText("Location"), "unplaced");
    await user().selectOptions(screen.getByLabelText("Warranty"), "");
    expect(names().map((n) => n[0])).toEqual(["E"]);
  });

  test("300 items render 100 rows, and Show more adds 100", async () => {
    fake.items = Array.from({ length: 300 }, (_, i) => item(String(i), { name: `Thing ${String(i).padStart(3, "0")}` }));
    renderAt("/items");
    expect(names()).toHaveLength(100);
    await user().click(screen.getByRole("button", { name: "Show more" }));
    expect(names()).toHaveLength(200);
    await user().click(screen.getByRole("button", { name: "Show more" }));
    expect(names()).toHaveLength(300);
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  test("a row shows the location path, quantity, warranty and a pending marker", () => {
    fake.items = [item("1", { name: "Drill", locationId: "g", quantity: 3, warrantyExpiresOn: "2026-12-20", pending: true })];
    renderAt("/items");
    const row = within(list()!).getByRole("listitem");
    expect(row).toHaveTextContent("Garage");
    expect(row).toHaveTextContent("Quantity: 3");
    expect(row).toHaveTextContent("Expiring soon");
    expect(row).toHaveTextContent("Waiting to sync");
  });
});

describe("trash", () => {
  test("moving an item to the trash removes it from the list, and Undo restores it", async () => {
    fake.items = [item("1", { name: "Drill", locationId: "g" }), item("2", { name: "Hammer", locationId: "g" })];
    renderAt("/items");
    await user().click(within(list()!).getByRole("link", { name: /Drill/ }));
    await user().click(screen.getByRole("button", { name: "Move to trash" }));
    expect(api.trashItem).toHaveBeenCalledWith(expect.anything(), "1");
    expect(names()).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Moved \"Drill\" to the trash.");
    await user().click(screen.getByRole("button", { name: "Undo" }));
    expect(api.restoreItem).toHaveBeenCalledWith(expect.anything(), "1");
    expect(names()).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  test("the trash page lists trashed items with the days left, and restores", async () => {
    fake.trash = [item("1", { name: "Old drill", deletedAt: { toMillis: () => Date.now() - 10 * 86_400_000 - 3_600_000 } })];
    renderAt("/trash");
    expect(screen.getByText("Old drill")).toBeInTheDocument();
    expect(screen.getByText("Days left: 20")).toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: "Restore Old drill" }));
    expect(api.restoreItem).toHaveBeenCalledWith(expect.anything(), "1");
    expect(screen.getByText("The trash is empty.")).toBeInTheDocument();
  });
});

describe("ItemPage", () => {
  test("after saving it says so and offers the way back to the list", () => {
    fake.items = [item("1", { name: "Drill" })];
    renderAt("/items/1", { saved: true });
    expect(screen.getByRole("status")).toHaveTextContent("The item was saved.");
    expect(screen.getByRole("link", { name: "Back to items" })).toHaveAttribute("href", "/items");
  });
  test("opened from the list it has the way back, without a saved notice", () => {
    fake.items = [item("1", { name: "Drill" })];
    renderAt("/items/1");
    expect(screen.queryByText("The item was saved.")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to items" })).toBeInTheDocument();
  });
  test("shows the details, path and warranty status", () => {
    fake.items = [item("1", { name: "Drill", locationId: "g", brand: "Bosch", tags: ["power"], warrantyExpiresOn: "2026-12-20", purchaseDate: "2025-12-20" })];
    renderAt("/items/1");
    expect(screen.getByRole("heading", { name: "Drill" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Garage" })).toHaveAttribute("href", "/locations/g");
    expect(screen.getByText("Bosch")).toBeInTheDocument();
    expect(screen.getByText("Expiring soon")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/items/1/edit");
  });

  test("an item whose location is unknown shows under No location", () => {
    fake.items = [item("1", { name: "Lost", locationId: "gone" })];
    renderAt("/items/1");
    expect(screen.getByText("No location")).toBeInTheDocument();
  });

  test("an unknown id shows not found with a link back, not a blank page", () => {
    renderAt("/items/zzz");
    expect(screen.getByText(/was not found/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to items" })).toHaveAttribute("href", "/items");
  });
});
