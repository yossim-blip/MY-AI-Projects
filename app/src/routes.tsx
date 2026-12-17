import { Navigate, Route, Routes } from "react-router-dom";
import { ResetPasswordPage } from "./auth/ResetPasswordPage";
import { SignInPage } from "./auth/SignInPage";
import { SignUpPage } from "./auth/SignUpPage";
import { SessionGate } from "./session/SessionGate";
import { AppShell } from "./shell/AppShell";
import { EmptyPage } from "./shell/EmptyPage";
import { useTranslation } from "react-i18next";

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

/** Placeholder until the settings page lands (Task 7). */
function SettingsPlaceholder() {
  const { t } = useTranslation();
  return <h1>{t("nav.settings")}</h1>;
}

/** Routes for a ready session, inside the app shell. `/` and unknown paths go to /items. */
export function SignedInRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/items" element={<EmptyPage section="items" />} />
        <Route path="/locations" element={<EmptyPage section="locations" />} />
        <Route path="/warranty" element={<EmptyPage section="warranty" />} />
        <Route path="/settings" element={<SettingsPlaceholder />} />
        <Route path="*" element={<Navigate to="/items" replace />} />
      </Route>
    </Routes>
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
