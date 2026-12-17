import { useRef } from "react";
import { GoogleAuthProvider, signInWithPopup } from "firebase/auth";
import { useTranslation } from "react-i18next";
import { auth } from "../firebase";
import { authErrorKey, errorCode } from "./authErrors";

/** "Continue with Google" button; reports translated errors through `onError`. */
export function GoogleButton({ onError }: { onError: (key: string | null) => void }) {
  const { t } = useTranslation();
  const inFlight = useRef(false); // a second click while the popup is open must not open another
  return (
    <button type="button" onClick={async () => {
      if (inFlight.current) return;
      inFlight.current = true;
      onError(null);
      try { await signInWithPopup(auth, new GoogleAuthProvider()); }
      catch (e) { onError(authErrorKey(errorCode(e))); }
      finally { inFlight.current = false; }
    }}>{t("auth.google")}</button>
  );
}
