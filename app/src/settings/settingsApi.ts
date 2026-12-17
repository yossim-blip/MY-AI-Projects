import { doc, serverTimestamp, updateDoc } from "firebase/firestore";
import type { Locale } from "@shelvx/shared";
import { db } from "../firebase";

/** Version of the marketing consent wording; bump when the text changes. */
export const CONSENT_TEXT_VERSION = "2026-12-v1";

/**
 * Online, waits for the server to confirm. Offline the write only settles after reconnecting, so it is not awaited:
 * it is reported as saved on this device, and `onRejected` runs if the server later refuses it.
 */
export async function persist(write: Promise<void>, onRejected: () => void): Promise<"server" | "device"> {
  if (navigator.onLine) { await write; return "server"; }
  write.catch(onRejected);
  return "device";
}

/** Turns alert emails on or off. */
export async function saveEmailEnabled(uid: string, emailEnabled: boolean): Promise<void> {
  await updateDoc(doc(db, "users", uid), { emailEnabled });
}

/** Saves the user's preferred language. */
export async function saveLocale(uid: string, locale: Locale): Promise<void> {
  await updateDoc(doc(db, "users", uid), { locale });
}

/** Records marketing consent (or its withdrawal) with server time and the wording version. */
export async function saveMarketingOptIn(uid: string, granted: boolean): Promise<void> {
  await updateDoc(doc(db, "users", uid), {
    marketingOptIn: { granted, changedAt: serverTimestamp(), textVersion: CONSENT_TEXT_VERSION },
  });
}

/** Renames a household (owner only; enforced by security rules). */
export async function renameHousehold(householdId: string, name: string): Promise<void> {
  await updateDoc(doc(db, "households", householdId), { name });
}
