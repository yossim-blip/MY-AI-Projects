/**
 * The invitation waiting on this device. A link (`/invite#<code>`) is remembered until it is accepted, declined or
 * found unusable, because signing up and verifying an email may reload the page. No Firebase import.
 */
import { useSyncExternalStore } from "react";

const KEY = "shelvx.invite";
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** The waiting invitation code, or null. It may be malformed: the server answers `invalid` for those. */
export const readInvite = (): string | null => localStorage.getItem(KEY);

/** Remembers the code of an opened link and removes it from the address bar and the history entry. */
export function captureInvite(): void {
  if (window.location.pathname !== "/invite") return;
  const code = window.location.hash.slice(1, 200);
  if (!code) return;
  localStorage.setItem(KEY, code);
  window.history.replaceState(window.history.state, "", "/invite");
  notify();
}

/** Forgets the waiting invitation. */
export function clearInvite(): void {
  localStorage.removeItem(KEY);
  notify();
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  window.addEventListener("storage", cb); // handled in another tab
  return () => { listeners.delete(cb); window.removeEventListener("storage", cb); };
};
/** The waiting invitation code; re-renders when it changes. */
export const usePendingInvite = (): string | null => useSyncExternalStore(subscribe, readInvite);
