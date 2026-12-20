import type { Locale } from "./locale";

/** Marketing consent record. `T` is the platform timestamp type. */
export interface MarketingOptIn<T> { granted: boolean; changedAt: T | null; textVersion: string }
/** Document `users/{uid}`. */
export interface UserProfile<T> {
  displayName: string; locale: Locale; activeHouseholdId: string;
  pushEnabled: boolean; emailEnabled: boolean; marketingOptIn: MarketingOptIn<T>;
  /** Set by the server while an account deletion waits for approval: access is suspended. */
  deletionRequestedAt?: T;
}
/** Document `households/{hid}`. */
export interface Household<T> {
  name: string; ownerUid: string; timeZone: string; createdAt: T;
  country: string | null; plan: "free";
  /** Set by the server while a deletion of the household waits for approval. */
  deletionRequestedAt?: T;
}
/** Document `households/{hid}/members/{uid}`. */
export interface Member<T> { uid: string; role: "owner" | "member"; displayName: string; joinedAt: T }
/** Input of the `bootstrapUser` callable. */
export type BootstrapRequest = { displayName: string; locale: Locale; timeZone: string };
/** Output of the `bootstrapUser` callable. */
export type BootstrapResult =
  | { status: "ready"; activeHouseholdId: string }
  | { status: "not_invited" }
  | { status: "verify_email" }
  | { status: "paused" }; // savings mode: no new people for now
