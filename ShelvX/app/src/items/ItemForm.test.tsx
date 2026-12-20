import { beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("../inventory/InventoryProvider", async () => (await import("../test/fakeInventory")).providerMock());
vi.mock("../inventory/inventoryApi", async () => (await import("../test/fakeInventory")).api);
vi.mock("../firebase", () => ({ db: {}, functions: {} }));

import { api, fake, item, loc, resetFake } from "../test/fakeInventory";
import { initI18n } from "../i18n";
import { ItemForm } from "./ItemForm";
import { ItemPage } from "./ItemPage";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/items/new" element={<ItemForm />} />
        <Route path="/items/:id/edit" element={<ItemForm />} />
        <Route path="/items/:id" element={<ItemPage />} />
        <Route path="/items" element={<p>list</p>} />
      </Routes>
    </MemoryRouter>,
  );
}
const user = () => userEvent.setup();

beforeEach(async () => {
  localStorage.clear();
  resetFake();
  fake.locations = [loc("l1", "Garage")];
  await initI18n();
});

describe("ItemForm", () => {
  test("submitting without a name: error linked by aria-describedby, focus on the field, nothing saved", async () => {
    renderAt("/items/new");
    await user().click(screen.getByRole("button", { name: "Save" }));
    const name = screen.getByLabelText("Name");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription(/Enter a name/);
    expect(name).toHaveFocus();
    expect(api.createItem).not.toHaveBeenCalled();
  });

  test("submitting twice quickly calls createItem once", async () => {
    renderAt("/items/new");
    await user().type(screen.getByLabelText("Name"), "Drill");
    await user().dblClick(screen.getByRole("button", { name: "Save" }));
    expect(api.createItem).toHaveBeenCalledTimes(1);
  });

  test("defaults: location is the only one, quantity 1, category other, condition good", async () => {
    renderAt("/items/new");
    await user().type(screen.getByLabelText("Name"), "Drill");
    await user().click(screen.getByRole("button", { name: "Save" }));
    expect(api.createItem.mock.calls[0]![1]).toMatchObject({
      name: "Drill", locationId: "l1", quantity: 1, category: "other", condition: "good", tags: [], purchaseDate: null, warrantyExpiresOn: null,
    });
  });

  test("saving offline returns to the item at once, marked as waiting to sync", async () => {
    fake.online = false;
    renderAt("/items/new");
    await user().type(screen.getByLabelText("Name"), "Drill");
    await user().click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "Drill" })).toBeInTheDocument();
    expect(screen.getByText("Waiting to sync")).toBeInTheDocument();
  });

  test("editing only the quantity sends only the quantity", async () => {
    fake.items = [item("i1", { name: "Drill", quantity: 2, tags: ["a"] })];
    renderAt("/items/i1/edit");
    const q = screen.getByLabelText("Quantity");
    await user().clear(q);
    await user().type(q, "3");
    await user().click(screen.getByRole("button", { name: "Save" }));
    expect(api.updateItem).toHaveBeenCalledTimes(1);
    expect(api.updateItem.mock.calls[0]![1]).toBe("i1");
    expect(api.updateItem.mock.calls[0]![2]).toEqual({ quantity: 3 });
  });

  test("an error inside More details opens it and focuses the field", async () => {
    renderAt("/items/new");
    await user().type(screen.getByLabelText("Name"), "Drill");
    await user().type(screen.getByLabelText(/Tags/), "a,b,c,d,e,f,g,h,i,j,k");
    await user().click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByLabelText(/Tags/)).toBeVisible();
    expect(screen.getByLabelText(/Tags/)).toHaveFocus();
    expect(screen.getByLabelText(/Tags/)).toHaveAccessibleDescription(/Up to 10 tags/);
    expect(api.createItem).not.toHaveBeenCalled();
  });

  test("an expiry before the purchase date is refused", async () => {
    renderAt("/items/new");
    await user().type(screen.getByLabelText("Name"), "Drill");
    await user().click(screen.getByText("More details"));
    await user().type(screen.getByLabelText("Purchase date"), "2026-05-01");
    await user().type(screen.getByLabelText("Warranty expires"), "2026-04-01");
    await user().click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByLabelText("Warranty expires")).toHaveAccessibleDescription(/before the purchase date/);
  });

  test("no locations and none chosen: the location error is linked to the new-location field", async () => {
    fake.locations = [];
    renderAt("/items/new");
    await user().type(screen.getByLabelText("Name"), "Box of cables");
    await user().click(screen.getByRole("button", { name: "Save" }));
    const input = screen.getByLabelText("New location name");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Choose a location.");
  });

  test("no locations: the user creates one by name without leaving, and it is selected", async () => {
    fake.locations = [];
    renderAt("/items/new");
    await user().type(screen.getByLabelText("New location name"), "Attic");
    await user().click(screen.getByRole("button", { name: "Create location" }));
    expect(api.createLocation).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Location")).toHaveDisplayValue("Attic");
    await user().type(screen.getByLabelText("Name"), "Box of cables");
    await user().click(screen.getByRole("button", { name: "Save" }));
    expect(api.createItem.mock.calls[0]![1]).toMatchObject({ locationId: expect.stringMatching(/^nl/) });
  });

  test("the location from the link is preselected, else the last used one", async () => {
    fake.locations = [loc("l1", "Garage"), loc("l2", "Attic")];
    const { unmount } = renderAt("/items/new?location=l2");
    expect(screen.getByLabelText("Location")).toHaveDisplayValue("Attic");
    unmount();
    localStorage.setItem("shelvx.user.u1.h1.lastLocation", "l2");
    renderAt("/items/new");
    expect(screen.getByLabelText("Location")).toHaveDisplayValue("Attic");
  });

  test("a saved item remembers its location as the last used", async () => {
    fake.locations = [loc("l1", "Garage"), loc("l2", "Attic")];
    renderAt("/items/new?location=l2");
    await user().type(screen.getByLabelText("Name"), "Drill");
    await user().click(screen.getByRole("button", { name: "Save" }));
    expect(localStorage.getItem("shelvx.user.u1.h1.lastLocation")).toBe("l2");
  });

  test("an unknown item to edit shows not found", () => {
    renderAt("/items/zzz/edit");
    expect(screen.getByText(/was not found/)).toBeInTheDocument();
  });
});
