import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/global.css";
import { initI18n } from "./i18n";
import { captureInvite } from "./households/pendingInvite";
import { watchRestart, wipeIfFlagged } from "./inventory/bootWipe";

// An invitation link: remember its code and take it out of the address bar. The second line covers a link opened in a running tab.
captureInvite();
window.addEventListener("hashchange", captureInvite);

// A wipe asked for by a lost household, or one that could not complete at sign-out, runs here, before Firestore opens it again.
watchRestart();
wipeIfFlagged().then(async () => {
  const { App } = await import("./App");
  await initI18n();
  createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
});
