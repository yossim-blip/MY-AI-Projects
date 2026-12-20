/** Household membership: switching, member list and the sharing callables. Everything here needs a network. */
import { collection, doc, onSnapshot, updateDoc, waitForPendingWrites, type Timestamp } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type {
  AcceptInviteResult, BootstrapRequest, CreateInviteResult, LeaveResult, Member, PendingInvite, PreviewInviteResult, TransferResult,
} from "@shelvx/shared";
import { clearPhotoCache } from "../files/photoCache";
import { auth, db, functions } from "../firebase";
import { getLocale } from "../i18n";
import { displayNameFor, refreshAuth, setPendingDisplayName } from "../session/bootstrapClient";

export type MemberRow = Member<Timestamp>;
/** Losing access waits this long for unsynced changes to reach the server before giving up. */
const PENDING_WRITES_TIMEOUT_MS = 10_000;

const call = async <I, O>(name: string, input: I): Promise<O> => (await httpsCallable<I, O>(functions, name)(input)).data;

/**
 * Opens another household. The session follows the profile change. The inventory of the previous one stays on the
 * device (coming back reads only changes); viewed photos are cleared.
 */
export async function switchHousehold(uid: string, householdId: string): Promise<void> {
  await clearPhotoCache();
  await updateDoc(doc(db, "users", uid), { activeHouseholdId: householdId });
}

/** Live members of a household, the owner first and then by joining date. Returns the unsubscribe function. */
export function watchMembers(householdId: string, onMembers: (m: MemberRow[]) => void, onError: (e: Error) => void): () => void {
  const rank = (m: MemberRow) => (m.role === "owner" ? 0 : 1);
  return onSnapshot(collection(db, `households/${householdId}/members`), (s) =>
    onMembers(s.docs.map((d) => d.data() as MemberRow).sort((a, b) => rank(a) - rank(b) || a.joinedAt.toMillis() - b.joinedAt.toMillis())), onError);
}

/** Creates an invitation link's code (owner). */
export const createInvite = (householdId: string) => call<object, CreateInviteResult>("createInvite", { householdId });
/** Waiting invitations (owner). */
export const listInvites = (householdId: string) => call<object, PendingInvite[]>("listInvites", { householdId });
/** Cancels a waiting invitation (owner). */
export const revokeInvite = (householdId: string, inviteId: string) => call<object, unknown>("revokeInvite", { householdId, inviteId });
/** What an invitation offers, before accepting it. */
export const previewInvite = (token: string) => call<object, PreviewInviteResult>("previewInvite", { token });

/** Accepts an invitation. Refreshes the ID token first, so a just-verified email counts. */
export async function acceptInvite(token: string): Promise<AcceptInviteResult> {
  const user = auth.currentUser!;
  await refreshAuth(user);
  const who: BootstrapRequest = {
    displayName: displayNameFor(user), locale: getLocale(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const result = await call<object, AcceptInviteResult>("acceptInvite", { token, ...who });
  if (result.status === "joined") setPendingDisplayName(null);
  return result;
}

/** Removes another member (owner). */
export const removeMember = (householdId: string, uid: string) => call<object, unknown>("removeMember", { householdId, uid });
/** Hands the household to another member (owner). */
export const transferOwnership = (householdId: string, uid: string) => call<object, TransferResult>("transferOwnership", { householdId, uid });

/** Waits until unsynced changes reached the server. Throws "pending writes" when that takes too long. */
export async function flushWrites(): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  await Promise.race([
    waitForPendingWrites(db),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("pending writes")), PENDING_WRITES_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
}

/** Leaves a household, after unsynced changes reached the server (it would refuse them afterwards). */
export async function leaveHousehold(householdId: string): Promise<LeaveResult> {
  await flushWrites();
  return call<object, LeaveResult>("leaveHousehold", { householdId });
}
