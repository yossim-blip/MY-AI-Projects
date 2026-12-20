/** Sharing a household: invitation limits, link format, and the requests and results of the sharing callables. */

/** An invitation link works for this many days. */
export const INVITE_DAYS = 7;
/** Invitations of one household that can wait at the same time. */
export const MAX_PENDING_INVITES = 10;

/** 32 random bytes in base64url. Anything else is not a code this app created. */
export const isInviteToken = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
/** The link to send. The code follows `#`, so browsers never send it to a server or put it in a referrer. */
export const inviteLink = (origin: string, token: string): string => `${origin}/invite#${token}`;

/** Why an invitation cannot be used. A cancelled or unknown one is `invalid`. */
export type InviteProblem = "invalid" | "expired" | "used";
/** Result of `createInvite`. The code is returned once and only its hash (`id`) is stored. */
export type CreateInviteResult = { status: "created"; token: string; id: string; expiresAtMs: number } | { status: "too_many" };
/** One waiting invitation, as its owner sees it. */
export interface PendingInvite { id: string; createdAtMs: number; expiresAtMs: number }
/** Result of `previewInvite`: what the invited person sees before accepting. */
export type PreviewInviteResult =
  | { status: "valid"; householdName: string; inviterName: string }
  | { status: "already_member"; householdId: string; householdName: string }
  | { status: InviteProblem };
/** Result of `acceptInvite`. */
export type AcceptInviteResult =
  | { status: "joined" | "already_member"; householdId: string }
  | { status: InviteProblem | "verify_email" | "paused" };
/** Result of `leaveHousehold`: an owner must hand over first, and a sole owner cannot leave. */
export type LeaveResult = { status: "left" | "must_transfer" | "sole_owner" };
/** Result of `transferOwnership`. */
export type TransferResult = { status: "transferred" | "not_member" };
