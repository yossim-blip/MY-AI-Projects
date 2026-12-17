import { GoogleAuthProvider, signInWithPopup } from "firebase/auth";
import { useTranslation } from "react-i18next";
import { auth } from "../firebase";
import { authErrorKey, errorCode } from "./authErrors";

/** "Continue with Google" button; reports translated errors through `onError`. */
export function GoogleButton({ onError }: { onError: (key: string | null) => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={async () => {
      onError(null);
      try { await signInWithPopup(auth, new GoogleAuthProvider()); }
      catch (e) { onError(authErrorKey(errorCode(e))); }
    }}>{t("auth.google")}</button>
  );
}
