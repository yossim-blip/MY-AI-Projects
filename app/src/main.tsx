import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/global.css";
import { initI18n } from "./i18n";
import { wipeIfFlagged } from "./inventory/bootWipe";

// A sign-out that could not clear the device cache finishes here, before Firestore opens it again.
wipeIfFlagged().then(async () => {
  const { App } = await import("./App");
  await initI18n();
  createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
});
