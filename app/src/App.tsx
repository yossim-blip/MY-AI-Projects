import { BrowserRouter } from "react-router-dom";
import { SessionProvider } from "./session/SessionProvider";
import { AppRoutes } from "./routes";
import { UpdatePrompt } from "./UpdatePrompt";

/** Root component: router, session provider and routes. */
export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <AppRoutes />
        <UpdatePrompt />
      </SessionProvider>
    </BrowserRouter>
  );
}
