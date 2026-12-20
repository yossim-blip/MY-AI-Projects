import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { DeletePage } from "./account/DeletePage";
import { ReportPage } from "./account/ReportPage";
import { useIsAdmin } from "./admin/useIsAdmin";
import { ResetPasswordPage } from "./auth/ResetPasswordPage";
import { SignInPage } from "./auth/SignInPage";
import { SignUpPage } from "./auth/SignUpPage";
import { HouseholdPage } from "./households/HouseholdPage";
import { HouseholdsProvider } from "./households/HouseholdsProvider";
import { useSession } from "./session/SessionProvider";
import { SettingsPage } from "./settings/SettingsPage";
import { SessionGate } from "./session/SessionGate";
import { AppShell } from "./shell/AppShell";
import { WarrantyPage } from "./warranty/WarrantyPage";
import { InventoryProvider } from "./inventory/InventoryProvider";
import { ItemForm } from "./items/ItemForm";
import { ItemPage } from "./items/ItemPage";
import { ItemsPage } from "./items/ItemsPage";
import { TrashPage } from "./items/TrashPage";
import { LocationsPage } from "./locations/LocationsPage";

/** Loaded only by administrators. */
const AdminPage = lazy(() => import("./admin/AdminPage"));
/** The administration screens, or the items page for anyone else. The server checks every action by itself. */
function AdminRoute() {
  const admin = useIsAdmin();
  if (admin === null) return null;
  return admin ? <Suspense fallback={null}><AdminPage /></Suspense> : <Navigate to="/items" replace />;
}

/** Routes for signed-out visitors; everything else goes to /sign-in. */
export function SignedOutRoutes() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/sign-up" element={<SignUpPage />} />
      <Route path="/invite" element={<Navigate to="/sign-up" replace />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="*" element={<Navigate to="/sign-in" replace />} />
    </Routes>
  );
}

/**
 * Routes for a ready session, inside the app shell. `/` and unknown paths go to /items. Switching households
 * remounts the inventory (its key), so no screen ever shows one household's rows under another's name.
 */
export function SignedInRoutes() {
  const { session } = useSession();
  const householdId = session.status === "ready" ? session.profile.activeHouseholdId : "";
  return (
    <HouseholdsProvider>
    <InventoryProvider key={householdId}>
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/items" element={<ItemsPage />} />
        <Route path="/items/new" element={<ItemForm />} />
        <Route path="/items/:id" element={<ItemPage />} />
        <Route path="/items/:id/edit" element={<ItemForm />} />
        <Route path="/trash" element={<TrashPage />} />
        <Route path="/locations" element={<LocationsPage />} />
        <Route path="/locations/:id" element={<LocationsPage />} />
        <Route path="/warranty" element={<WarrantyPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/household" element={<HouseholdPage />} />
        <Route path="/delete-account" element={<DeletePage type="account" />} />
        <Route path="/delete-household" element={<DeletePage type="household" />} />
        <Route path="/report" element={<ReportPage />} />
        <Route path="/admin/*" element={<AdminRoute />} />
        <Route path="*" element={<Navigate to="/items" replace />} />
      </Route>
    </Routes>
    </InventoryProvider>
    </HouseholdsProvider>
  );
}

/** All routes, behind the session gate. */
export function AppRoutes() {
  return (
    <SessionGate signedOut={<SignedOutRoutes />}>
      <SignedInRoutes />
    </SessionGate>
  );
}
