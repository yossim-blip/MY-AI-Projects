import { Navigate, Route, Routes } from "react-router-dom";
import { ResetPasswordPage } from "./auth/ResetPasswordPage";
import { SignInPage } from "./auth/SignInPage";
import { SignUpPage } from "./auth/SignUpPage";
import { SettingsPage } from "./settings/SettingsPage";
import { SessionGate } from "./session/SessionGate";
import { AppShell } from "./shell/AppShell";
import { EmptyPage } from "./shell/EmptyPage";
import { InventoryProvider } from "./inventory/InventoryProvider";
import { ItemForm } from "./items/ItemForm";
import { ItemPage } from "./items/ItemPage";
import { ItemsPage } from "./items/ItemsPage";
import { TrashPage } from "./items/TrashPage";
import { LocationsPage } from "./locations/LocationsPage";

/** Routes for signed-out visitors; everything else goes to /sign-in. */
export function SignedOutRoutes() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/sign-up" element={<SignUpPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="*" element={<Navigate to="/sign-in" replace />} />
    </Routes>
  );
}

/** Routes for a ready session, inside the app shell. `/` and unknown paths go to /items. */
export function SignedInRoutes() {
  return (
    <InventoryProvider>
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/items" element={<ItemsPage />} />
        <Route path="/items/new" element={<ItemForm />} />
        <Route path="/items/:id" element={<ItemPage />} />
        <Route path="/items/:id/edit" element={<ItemForm />} />
        <Route path="/trash" element={<TrashPage />} />
        <Route path="/locations" element={<LocationsPage />} />
        <Route path="/locations/:id" element={<LocationsPage />} />
        <Route path="/warranty" element={<EmptyPage section="warranty" />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/items" replace />} />
      </Route>
    </Routes>
    </InventoryProvider>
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
