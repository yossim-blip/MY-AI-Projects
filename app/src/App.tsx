import { BrowserRouter } from "react-router-dom";
import { SessionProvider } from "./session/SessionProvider";
import { AppRoutes } from "./routes";

/** Root component: router, session provider and routes. */
export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <AppRoutes />
      </SessionProvider>
    </BrowserRouter>
  );
}
