const KEYS: Record<string, string> = {
  "auth/invalid-credential": "invalidCredentials",
  "auth/user-not-found": "invalidCredentials",
  "auth/wrong-password": "invalidCredentials",
  "auth/email-already-in-use": "emailInUse",
  "auth/weak-password": "weakPassword",
  "auth/popup-closed-by-user": "cancelled",
  "auth/cancelled-popup-request": "cancelled",
  "auth/network-request-failed": "network",
  "auth/too-many-requests": "tooMany",
  "auth/user-disabled": "disabled",
};

/** Maps a Firebase Auth error code to a translation key; unknown codes become the generic message. */
export function authErrorKey(code: string): string {
  return `auth.error.${KEYS[code] ?? "generic"}`;
}

/** Extracts the Firebase error code from an unknown thrown value. */
export function errorCode(e: unknown): string {
  return typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
}
