/**
 * Push on this device: asking for permission, storing the device for the server and ending the subscription.
 * Which person turned it on is kept in `localStorage`, because the browser has one subscription for all accounts.
 */
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { db, firebaseApp } from "../firebase";

const KEY = "shelvx.push";
const REFRESH_AFTER_MS = 7 * 86_400_000;
const SIGN_OUT_WAIT_MS = 2_000;

/** This browser's registration: whose it is, its document id and when the server last got its token. */
interface Here { uid: string; id: string; at: number }
export type PushSupport = "ready" | "denied" | "needs_install" | "unsupported";

function readHere(uid: string): Here | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Here | null;
    return v?.uid === uid && typeof v.id === "string" ? v : null;
  } catch { return null; }
}
const deviceRef = (h: Here) => doc(db, "users", h.uid, "devices", h.id);

/** What this browser can do. An iPhone or iPad gets push only after the app is added to the Home Screen. */
export function pushSupport(): PushSupport {
  if ("Notification" in window && "PushManager" in window && "serviceWorker" in navigator) {
    return Notification.permission === "denied" ? "denied" : "ready";
  }
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const installed = (navigator as { standalone?: boolean }).standalone === true;
  return ios && !installed ? "needs_install" : "unsupported";
}

/** Whether this person turned notifications on in this browser. */
export const isPushOnHere = (uid: string): boolean => readHere(uid) !== null;

/** The address the server sends to. With the emulators there is no push service, so a local name stands in. */
async function pushToken(id: string): Promise<string> {
  if (import.meta.env.VITE_USE_EMULATORS === "true") return `local-${id}`;
  const { getMessaging, getToken } = await import("firebase/messaging"); // loaded only by people who use it
  return getToken(getMessaging(firebaseApp), {
    vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY as string, serviceWorkerRegistration: await navigator.serviceWorker.ready,
  });
}

/** Sends this device's token to the server and remembers when. */
async function register(uid: string, id: string): Promise<void> {
  const here: Here = { uid, id, at: Date.now() };
  await setDoc(deviceRef(here), { fcmToken: await pushToken(id), lastSeenAt: serverTimestamp() });
  localStorage.setItem(KEY, JSON.stringify(here));
}

/** Ends the browser's subscription, so nothing more can arrive here even if the server still knows the token. */
async function endSubscription(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    await (await registration?.pushManager?.getSubscription())?.unsubscribe();
  } catch { /* no subscription to end */ }
}

/** Asks for permission and turns notifications on here. Without permission nothing changes. Throws when saving fails. */
export async function enablePush(uid: string): Promise<"on" | "denied" | "dismissed"> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "dismissed";
  await register(uid, readHere(uid)?.id ?? crypto.randomUUID());
  try { await updateDoc(doc(db, "users", uid), { pushEnabled: true }); } catch (e) { localStorage.removeItem(KEY); throw e; }
  return "on";
}

/** Turns notifications off here. The account's own choice is turned off with its last device. */
export async function disablePush(uid: string): Promise<void> {
  const here = readHere(uid);
  if (here) await deleteDoc(deviceRef(here));
  localStorage.removeItem(KEY);
  await endSubscription();
  if ((await getDocs(collection(db, `users/${uid}/devices`))).empty) await updateDoc(doc(db, "users", uid), { pushEnabled: false });
}

/**
 * Before sign-out: this device must not show this person's alerts any more. Never blocks the sign-out for long:
 * if the server cannot be told, the ended subscription makes it forget the device on the next alert.
 */
export async function unsubscribeDevice(uid: string): Promise<void> {
  const here = readHere(uid);
  if (!here) return;
  localStorage.removeItem(KEY);
  const removed = deleteDoc(deviceRef(here)).catch(() => {});
  const ended = endSubscription();
  await Promise.race([navigator.onLine ? Promise.all([removed, ended]) : ended, new Promise((r) => setTimeout(r, SIGN_OUT_WAIT_MS))]);
}

/** At start: confirms the device once a week (browsers replace tokens), or forgets it when permission was taken back. */
export async function refreshPush(uid: string): Promise<void> {
  const here = readHere(uid);
  if (!here) return;
  if (pushSupport() !== "ready" || Notification.permission !== "granted") {
    localStorage.removeItem(KEY);
    void deleteDoc(deviceRef(here)).catch(() => {});
    return;
  }
  if (!navigator.onLine || Date.now() - here.at < REFRESH_AFTER_MS) return;
  try { await register(uid, here.id); } catch { /* tried again at the next start */ }
}
