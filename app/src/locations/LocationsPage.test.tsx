import { beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/** A tiny fake inventory: pages read it through the mocked hooks and writes change it at once, like the cache does. */
const fake = vi.hoisted(() => {
  const subs = new Set<() => void>();
  const s = {
    locations: [] as { id: string; name: string; kind: string; parentId: string | null; deletedAt: null; pending: boolean }[],
    items: [] as { id: string; name: string; locationId: string; deletedAt: null; pending: boolean }[],
    online: true, nextId: 1,
    notify() { subs.forEach((f) => f()); },
    subscribe(f: () => void) { subs.add(f); return () => subs.delete(f); },
    deleteLocation: vi.fn(),
    updateSpy: vi.fn(),
  };
  return s;
});
vi.mock("../inventory/InventoryProvider", async () => {
  const React = await import("react");
  const { buildTree } = await import("@shelvx/shared");
  return {
    useWriteContext: () => ({ uid: "u", householdId: "h", onError: () => {} }),
    useInventory: () => {
      const [, force] = React.useReducer((n: number) => n + 1, 0);
      React.useEffect(() => { const off = fake.subscribe(force); return () => { off(); }; }, []);
      return { loaded: true, items: fake.items, locations: fake.locations, trash: [], today: "2026-12-17", pendingCount: 0, writeError: null,
        tree: buildTree(fake.locations.map((l) => ({ id: l.id, name: l.name, kind: l.kind as never, parentId: l.parentId }))) };
    },
  };
});
vi.mock("../inventory/inventoryApi", () => ({
  createLocation: (_c: unknown, input: { name: string; kind: string; parentId: string | null }) => {
    const id = `new${fake.nextId++}`;
    fake.locations = [...fake.locations, { id, ...input, deletedAt: null, pending: true }];
    fake.notify();
    return id;
  },
  updateLocation: (_c: unknown, id: string, ch: Record<string, unknown>) => {
    fake.updateSpy(id, ch);
    fake.locations = fake.locations.map((l) => (l.id === id ? { ...l, ...ch } : l));
    fake.notify();
  },
  deleteLocation: (...a: unknown[]) => fake.deleteLocation(...a),
}));
vi.mock("../shell/useOnline", () => ({ useOnline: () => fake.online }));
vi.mock("../firebase", () => ({ db: {}, functions: {} }));

import { initI18n } from "../i18n";
import { LocationsPage } from "./LocationsPage";

const loc = (id: string, name: string, parentId: string | null = null) => ({ id, name, kind: "room", parentId, deletedAt: null, pending: false });
const item = (id: string, name: string, locationId: string) => ({ id, name, locationId, deletedAt: null, pending: false });

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/locations" element={<LocationsPage />} />
        <Route path="/locations/:id" element={<LocationsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  localStorage.clear();
  Object.assign(fake, { locations: [], items: [], online: true, nextId: 1 });
  fake.deleteLocation.mockReset();
  await initI18n();
});

describe("LocationsPage", () => {
  test('creating "מדף 1" inside "מחסן" shows it under that location at once', async () => {
    fake.locations = [loc("w", "מחסן")];
    renderAt("/locations/w");
    await userEvent.click(screen.getByRole("button", { name: "Add sub-location" }));
    await userEvent.type(screen.getByLabelText("Name"), "מדף 1");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const list = screen.getByRole("list", { name: "Sub-locations" });
    expect(within(list).getByRole("link", { name: /מדף 1/ })).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument(); // form closed
  });

  test("a blank name is refused with a message and nothing is created", async () => {
    fake.locations = [loc("w", "Warehouse")];
    renderAt("/locations/w");
    await userEvent.click(screen.getByRole("button", { name: "Add sub-location" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(/Enter a name/);
    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(fake.locations).toHaveLength(1);
  });

  test("renaming sends only the name, so it cannot undo someone else's move", async () => {
    fake.locations = [loc("a", "A"), loc("b", "B", "a")];
    renderAt("/locations/b");
    await userEvent.click(screen.getByRole("button", { name: "Rename or move" }));
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "B2");
    fake.updateSpy.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(fake.updateSpy).toHaveBeenCalledWith("b", { name: "B2" });
  });

  test("the picker for a location being moved excludes it and its descendants", async () => {
    fake.locations = [loc("a", "A"), loc("b", "B", "a"), loc("c", "C", "b"), loc("d", "D")];
    renderAt("/locations/b");
    await userEvent.click(screen.getByRole("button", { name: "Rename or move" }));
    const options = within(screen.getByLabelText("Inside")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Top level (not inside another location)", "A", "D"]);
  });

  test("deleting a non-empty location explains it must be emptied; nothing disappears", async () => {
    fake.locations = [loc("w", "Warehouse")];
    fake.items = [item("i1", "Drill", "w")];
    renderAt("/locations/w");
    await userEvent.click(screen.getByRole("button", { name: "Delete location" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/still has items or sub-locations/);
    expect(screen.getByRole("heading", { name: "Warehouse" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Drill" })).toBeInTheDocument();
    expect(fake.deleteLocation).not.toHaveBeenCalled();
  });

  test("the server finding contents this device does not show (e.g. locations set inside each other) says what to do", async () => {
    fake.locations = [loc("w", "Warehouse")];
    fake.deleteLocation.mockResolvedValue("not_empty");
    renderAt("/locations/w");
    await userEvent.click(screen.getByRole("button", { name: "Delete location" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/not shown here.*inside each other.*no parent/);
  });

  test("deleting an empty location calls the server and returns to the list", async () => {
    fake.locations = [loc("w", "Warehouse")];
    fake.deleteLocation.mockResolvedValue("deleted");
    renderAt("/locations/w");
    await userEvent.click(screen.getByRole("button", { name: "Delete location" }));
    expect(fake.deleteLocation).toHaveBeenCalledWith("h", "w");
    expect(await screen.findByRole("heading", { name: "Locations" })).toBeInTheDocument();
  });

  test("deleting offline: the button is disabled and the page says why", () => {
    fake.online = false;
    fake.locations = [loc("w", "Warehouse")];
    renderAt("/locations/w");
    const button = screen.getByRole("button", { name: "Delete location" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/needs a connection/);
  });

  test("no locations yet: the empty state has one add button", () => {
    renderAt("/locations");
    expect(screen.getByText("No locations yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add location" })).toHaveLength(1);
  });

  test('items with an unknown location appear under a "No location" entry with their count', () => {
    fake.locations = [loc("w", "Warehouse")];
    fake.items = [item("i1", "Lost 1", "gone"), item("i2", "Lost 2", "gone"), item("i3", "Placed", "w")];
    renderAt("/locations");
    const entry = screen.getByRole("link", { name: /No location/ });
    expect(entry).toHaveTextContent("2");
    expect(entry).toHaveAttribute("href", "/items?location=unplaced");
  });

  test("an unknown location id shows not found with a way back", () => {
    renderAt("/locations/zzz");
    expect(screen.getByText(/was not found/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to locations" })).toHaveAttribute("href", "/locations");
  });

  test("a location page shows the breadcrumb, its items and an add-item link prefilled with the location", () => {
    fake.locations = [loc("h", "House"), loc("g", "Garage", "h")];
    fake.items = [item("i1", "Drill", "g")];
    renderAt("/locations/g");
    const crumbs = screen.getByRole("navigation", { name: "Location path" });
    expect(within(crumbs).getByRole("link", { name: "House" })).toHaveAttribute("href", "/locations/h");
    expect(screen.getByRole("link", { name: "Drill" })).toHaveAttribute("href", "/items/i1");
    expect(screen.getByRole("link", { name: "Add item here" })).toHaveAttribute("href", "/items/new?location=g");
  });
});
