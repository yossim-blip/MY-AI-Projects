import type { User } from "firebase/auth";
import { doc, getDoc, onSnapshot, type Timestamp } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { BootstrapRequest, BootstrapResult, Household, UserProfile } from "@shelvx/shared";
import { db, functions } from "../firebase";
import { getLocale } from "../i18n";

export type Profile = UserProfile<Timestamp>;
export type HouseholdDoc = Household<Timestamp>;
export type SetupOutcome =
  | { status: "not_invited" }
  | { status: "ready"; profile: Profile; household: HouseholdDoc };

let pendingDisplayName: string | null = null;

/** Remembers the name typed on the sign-up form, used by the setup that follows account creation. */
export function setPendingDisplayName(name: string): void {
  pendingDisplayName = name;
}

/** Name to store: sign-up form name, else the Auth display name, else the email prefix. */
function displayNameFor(user: User): string {
  const name = (pendingDisplayName ?? user.displayName ?? "").trim();
  return (name || (user.email ?? "").split("@")[0] || "User").slice(0, 80);
}

/**
 * Runs server-side setup (allowlist check, profile and household creation; idempotent)
 * and loads the resulting profile and household. Throws on network/server failure.
 */
export async function runSetup(user: User): Promise<SetupOutcome> {
  const call = httpsCallable<BootstrapRequest, BootstrapResult>(functions, "bootstrapUser");
  const { data } = await call({
    displayName: displayNameFor(user),
    locale: getLocale(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  if (data.status === "not_invited") return { status: "not_invited" };
  const [profile, household] = await Promise.all([
    getDoc(doc(db, "users", user.uid)),
    getDoc(doc(db, "households", data.activeHouseholdId)),
  ]);
  if (!profile.exists() || !household.exists()) throw new Error("setup incomplete");
  pendingDisplayName = null;
  return { status: "ready", profile: profile.data() as Profile, household: household.data() as HouseholdDoc };
}

/** Live-updates profile and household after setup. Returns the unsubscribe function. */
export function watchReady(
  uid: string, householdId: string,
  onProfile: (p: Profile) => void, onHousehold: (h: HouseholdDoc) => void,
): () => void {
  const stopProfile = onSnapshot(doc(db, "users", uid), (s) => s.exists() && onProfile(s.data() as Profile));
  const stopHome = onSnapshot(doc(db, "households", householdId), (s) => s.exists() && onHousehold(s.data() as HouseholdDoc));
  return () => { stopProfile(); stopHome(); };
}
