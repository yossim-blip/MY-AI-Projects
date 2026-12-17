import type { User } from "firebase/auth";
import { doc, getDoc, getDocFromCache, getDocFromServer, onSnapshot, type DocumentReference, type DocumentSnapshot, type Timestamp } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { BootstrapRequest, BootstrapResult, Household, UserProfile } from "@shelvx/shared";
import { db, functions } from "../firebase";
import { readInvite } from "../households/pendingInvite";
import { getLocale } from "../i18n";

export type Profile = UserProfile<Timestamp>;
export type HouseholdDoc = Household<Timestamp>;
export type SetupOutcome =
  | { status: "not_invited" }
  | { status: "verify_email" }
  | { status: "invited" }
  | { status: "paused" }
  | { status: "deletion_pending" }
  | { status: "ready"; profile: Profile; household: HouseholdDoc };

let pendingDisplayName: string | null = null;

/** Remembers the name typed on the sign-up form, used by the setup that follows account creation. `null` forgets it. */
export function setPendingDisplayName(name: string | null): void {
  pendingDisplayName = name;
}

/** Name to store: sign-up form name, else the Auth display name, else the email prefix. */
export function displayNameFor(user: User): string {
  const name = (pendingDisplayName ?? user.displayName ?? "").trim();
  return (name || (user.email ?? "").split("@")[0] || "User").slice(0, 80);
}

/** Device cache first, so a returning user can open the app offline; the server only when it is not cached. */
async function readCachedFirst(ref: DocumentReference): Promise<DocumentSnapshot> {
  try {
    const cached = await getDocFromCache(ref);
    if (cached.exists()) return cached;
  } catch { /* not cached */ }
  return getDoc(ref);
}

const MISSING_RETRIES_MS = [200, 500, 1000];

/** A household this person belongs to, from the device if it was opened here before. Throws when it cannot be read. */
export async function loadHousehold(householdId: string): Promise<HouseholdDoc> {
  const ref = doc(db, "households", householdId);
  let household = await readCachedFirst(ref);
  // Several tabs that start together on an empty cache can be told for a moment that an existing document is missing.
  for (const ms of MISSING_RETRIES_MS) {
    if (household.exists()) break;
    await new Promise((r) => setTimeout(r, ms));
    household = await getDocFromServer(ref);
  }
  if (!household.exists()) throw new Error("household missing");
  return household.data() as HouseholdDoc;
}

/** Loads profile and household (live listeners refresh them afterwards); null when the profile does not exist yet. A person waiting for deletion has no access to load. */
async function loadReady(uid: string): Promise<{ profile: Profile; household: HouseholdDoc } | "deletion_pending" | null> {
  const profile = await readCachedFirst(doc(db, "users", uid));
  if (!profile.exists()) return null;
  let p = profile.data() as Profile;
  if (p.deletionRequestedAt) {
    // The request may have been cancelled on another device since this copy was stored.
    try { p = (await getDocFromServer(doc(db, "users", uid))).data() as Profile; } catch { /* offline: stays closed */ }
    if (p?.deletionRequestedAt) return "deletion_pending";
    if (!p) return null;
  }
  try {
    return { profile: p, household: await loadHousehold(p.activeHouseholdId) };
  } catch (e) {
    // The cached profile may point to a household this person was removed from since: ask the server once.
    const fresh = (await getDoc(doc(db, "users", uid))).data() as Profile | undefined;
    if (!fresh || fresh.activeHouseholdId === p.activeHouseholdId) throw e;
    return { profile: fresh, household: await loadHousehold(fresh.activeHouseholdId) };
  }
}

/** Re-reads the account and forces a fresh ID token (picks up a newly verified email). */
export async function refreshAuth(user: User): Promise<void> {
  await user.reload();
  await user.getIdToken(true);
}

/**
 * Loads the user's profile and household. Only a user with no profile yet calls the server-side
 * setup (allowlist check, profile and household creation; idempotent), so returning users
 * are never blocked by a function outage. A new user with an invitation waiting on this device
 * sees the invitation first (`invited`): accepting it creates the profile. Throws on network/server failure.
 */
export async function runSetup(user: User): Promise<SetupOutcome> {
  const existing = await loadReady(user.uid);
  if (existing === "deletion_pending") return { status: existing };
  if (existing) return { status: "ready", ...existing };
  if (readInvite() !== null) return { status: user.emailVerified ? "invited" : "verify_email" };
  const call = httpsCallable<BootstrapRequest, BootstrapResult>(functions, "bootstrapUser");
  const { data } = await call({
    displayName: displayNameFor(user),
    locale: getLocale(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  if (data.status !== "ready") return { status: data.status };
  const created = await loadReady(user.uid);
  if (!created || created === "deletion_pending") throw new Error("setup incomplete");
  pendingDisplayName = null;
  return { status: "ready", ...created };
}

/** Live-updates profile and household after setup. A household that became unreadable is handled by the profile change. Returns the unsubscribe function. */
export function watchReady(
  uid: string, householdId: string,
  onProfile: (p: Profile) => void, onHousehold: (h: HouseholdDoc) => void,
): () => void {
  const stopProfile = onSnapshot(doc(db, "users", uid), (s) => s.exists() && onProfile(s.data() as Profile), () => {});
  const stopHome = onSnapshot(doc(db, "households", householdId), (s) => s.exists() && onHousehold(s.data() as HouseholdDoc), () => {});
  return () => { stopProfile(); stopHome(); };
}
