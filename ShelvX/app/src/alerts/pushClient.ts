/**
 * Push on this device: asking for permission, storing the device for the server and ending the subscription.
 * Which person turned it on is kept in `localStorage`, because the browser has one subscription for all accounts.
 */
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { db, firebaseApp } from "../firebase";

const KEY = "shelvx.push";
const REFRESH_AFTER_MS = 86_400_000;
const SIGN_OUT_WAIT_MS = 2_000;
const SERVER_WAIT_MS = 10_000;

/** This browser's registration: whose it is, its document id and when the server last got its token. */
interface Here { uid: string; id: string; at: number }
export type PushSupport = "ready" | "denied" | "needs_install" | "unsupported";

function readHere(uid: string): Here | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Here | null;
    return v?.uid === uid && typeof v.id === "string" ? v : null;
  } catch { return null; }
}
/** Whether `work` finished within `ms`. Firestore writes wait for ever on a connection that only looks alive. */
const finishes = (work: Promise<unknown>, ms: number): Promise<boolean> =>
  Promise.race([work.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);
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

/**
 * Sends this device's token to the server. It is remembered here first, so that whatever happens next, signing out
 * knows there is a device to remove.
 */
async function register(uid: string, id: string): Promise<void> {
  const here: Here = { uid, id, at: Date.now() };
  localStorage.setItem(KEY, JSON.stringify(here));
  await setDoc(deviceRef(here), { fcmToken: await pushToken(id), lastSeenAt: serverTimestamp() });
}

/**
 * Ends the browser's subscription, so nothing more can arrive here even if the server still knows the token, and
 * closes alerts that are still on the screen.
 */
async function endSubscription(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    for (const n of await registration?.getNotifications() ?? []) n.close();
    await (await registration?.pushManager?.getSubscription())?.unsubscribe();
  } catch { /* no subscription to end */ }
}

/** Removes this device locally at once and on the server when it answers. Returns the server part. */
function forget(here: Here): Promise<void> {
  localStorage.removeItem(KEY);
  return deleteDoc(deviceRef(here)).catch(() => {}); // the ended subscription makes the server forget it on the next alert
}

/**
 * Asks for permission and turns notifications on here. Without permission nothing changes. When saving fails or the
 * server does not answer, everything is undone and it throws.
 */
export async function enablePush(uid: string): Promise<"on" | "denied" | "dismissed"> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "dismissed";
  const save = async () => {
    await register(uid, readHere(uid)?.id ?? crypto.randomUUID());
    await updateDoc(doc(db, "users", uid), { pushEnabled: true });
  };
  try {
    if (!(await finishes(save(), SERVER_WAIT_MS))) throw new Error("no answer from the server");
  } catch (e) {
    const here = readHere(uid);
    if (here) void forget(here);
    await endSubscription();
    throw e;
  }
  return "on";
}

/**
 * Turns notifications off here, at once even if the server is slow. The account's own choice is turned off with its
 * last device.
 */
export async function disablePush(uid: string): Promise<void> {
  const here = readHere(uid);
  const removed = here ? forget(here) : Promise.resolve();
  await endSubscription();
  const tell = async () => {
    await removed;
    if ((await getDocs(collection(db, `users/${uid}/devices`))).empty) await updateDoc(doc(db, "users", uid), { pushEnabled: false });
  };
  await finishes(tell().catch(() => {}), SERVER_WAIT_MS);
}

/** Before sign-out: this device must not show this person's alerts any more. Never holds the sign-out up for long. */
export async function unsubscribeDevice(uid: string): Promise<void> {
  const here = readHere(uid);
  const removed = here ? forget(here) : Promise.resolve();
  const ended = endSubscription();
  await finishes(navigator.onLine ? Promise.all([removed, ended]) : ended, SIGN_OUT_WAIT_MS);
}

/**
 * At start, with the person who is signed in or null: ends alerts of someone else, whose session ended without the
 * sign-out button (password reset, disabled account).
 */
export async function dropForeignPush(uid: string | null): Promise<void> {
  if (localStorage.getItem(KEY) === null || (uid !== null && readHere(uid))) return;
  localStorage.removeItem(KEY);
  await endSubscription();
}

/** At start: confirms the device once a day (browsers replace tokens, and the server may have dropped it), or forgets it when permission was taken back. */
export async function refreshPush(uid: string): Promise<void> {
  const here = readHere(uid);
  if (!here) return;
  if (pushSupport() !== "ready" || Notification.permission !== "granted") {
    void forget(here);
    return;
  }
  if (!navigator.onLine || Date.now() - here.at < REFRESH_AFTER_MS) return;
  try { await register(uid, here.id); } catch { /* tried again at the next start */ }
}
