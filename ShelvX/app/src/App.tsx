import { BrowserRouter } from "react-router-dom";
import { ErrorBoundary, watchErrors } from "./account/ErrorReporter";
import { SessionProvider } from "./session/SessionProvider";
import { AppRoutes } from "./routes";
import { UpdatePrompt } from "./UpdatePrompt";

watchErrors();

/** Root component: router, session provider, routes and the screen shown when one of them crashes. */
export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <ErrorBoundary><AppRoutes /></ErrorBoundary>
        <UpdatePrompt />
      </SessionProvider>
    </BrowserRouter>
  );
}
