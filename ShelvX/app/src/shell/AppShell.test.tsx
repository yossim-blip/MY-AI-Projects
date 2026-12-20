import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const state = vi.hoisted(() => ({ verified: false, resend: vi.fn() }));
vi.mock("../firebase", () => ({ auth: { currentUser: { uid: "dana" } }, db: {}, functions: {} }));
vi.mock("firebase/auth", () => ({ sendEmailVerification: state.resend }));
vi.mock("../session/SessionProvider", () => ({
  useSession: () => ({
    session: {
      status: "ready", uid: "dana", email: "dana@example.com", emailVerified: state.verified,
      profile: { displayName: "Dana", locale: "en", activeHouseholdId: "h1" },
      household: { name: "Dana's home", ownerUid: "dana" },
    },
    retrySetup: vi.fn(), signOut: vi.fn(),
  }),
}));

const homes = vi.hoisted(() => ({ list: [] as { id: string; name: string }[], open: vi.fn() }));
vi.mock("../households/HouseholdsProvider", () => ({ HouseholdsProvider: ({ children }: { children: unknown }) => children, useHouseholds: () => homes.list }));
vi.mock("../households/householdsApi", () => ({ switchHousehold: homes.open, watchMembers: () => () => {} }));
vi.mock("../inventory/InventoryProvider", () => ({
  InventoryProvider: ({ children }: { children: unknown }) => children,
  useClearWriteError: () => () => {},
  useWriteContext: () => ({ uid: "dana", householdId: "h1", onError: () => {} }),
  useInventory: () => ({ pendingCount: 0, writeError: null, items: [], trash: [], locations: [], loaded: true, today: "2026-12-17", tree: { roots: [], has: () => false } }),
}));

import { initI18n } from "../i18n";
import { SignedInRoutes } from "../routes";

function renderAt(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><SignedInRoutes /></MemoryRouter>);
}

beforeEach(async () => {
  localStorage.clear();
  state.verified = true;
  state.resend.mockReset().mockResolvedValue(undefined);
  await initI18n();
});

describe("AppShell", () => {
  test("each nav link has a decorative icon and keeps its text as the name", () => {
    renderAt("/items");
    const links = within(screen.getByRole("navigation")).getAllByRole("link");
    for (const link of links) expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(links.map((l) => l.textContent)).toEqual(["Items", "Locations", "Warranty", "Settings"]);
  });

  test("renders one nav with four links and marks /items as current", () => {
    renderAt("/items");
    expect(screen.getAllByRole("navigation")).toHaveLength(1);
    expect(within(screen.getByRole("navigation")).getAllByRole("link")).toHaveLength(4);
    expect(screen.getByRole("link", { name: "Items" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Settings" })).not.toHaveAttribute("aria-current");
  });
  test("shows the household name in the header", () => {
    renderAt("/items");
    expect(screen.getByRole("banner")).toHaveTextContent("Dana's home");
  });
  test("/unknown redirects to /items", () => {
    renderAt("/unknown");
    expect(screen.getByRole("link", { name: "Items" })).toHaveAttribute("aria-current", "page");
  });
  test("unverified email shows a banner with a working resend button", async () => {
    state.verified = false;
    renderAt("/items");
    await userEvent.click(screen.getByRole("button", { name: "Resend verification email" }));
    expect(state.resend).toHaveBeenCalledTimes(1);
  });
  test("verified email shows no banner", () => {
    renderAt("/items");
    expect(screen.queryByRole("button", { name: "Resend verification email" })).not.toBeInTheDocument();
  });

  describe("household switcher", () => {
    beforeEach(() => { homes.open.mockReset().mockResolvedValue(undefined); homes.list = [{ id: "h1", name: "Dana's home" }, { id: "h2", name: "Cabin" }]; });
    afterEach(() => { homes.list = []; vi.restoreAllMocks(); });
    test("is absent with one household", () => {
      homes.list = [{ id: "h1", name: "Dana's home" }];
      renderAt("/items");
      expect(screen.queryByRole("combobox", { name: "Household" })).not.toBeInTheDocument();
    });
    test("opens the chosen household and goes to the items list", async () => {
      renderAt("/warranty");
      const select = screen.getByRole("combobox", { name: "Household" });
      expect(select).toHaveDisplayValue("Dana's home");
      await userEvent.selectOptions(select, "Cabin");
      expect(homes.open).toHaveBeenCalledWith("dana", "h2");
      expect(screen.getByRole("link", { name: "Items" })).toHaveAttribute("aria-current", "page");
    });
    test("a refused switch says so", async () => {
      homes.open.mockRejectedValue(new Error("denied"));
      renderAt("/items");
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "Household" }), "Cabin");
      expect(await screen.findByRole("alert")).toHaveTextContent("could not be opened");
    });
    test("is disabled offline", () => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      renderAt("/items");
      expect(screen.getByRole("combobox", { name: "Household" })).toBeDisabled();
    });
  });
});
