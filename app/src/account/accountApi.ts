/** Deleting an account or a household, and reporting a problem. Everything here needs a network. */
import { EmailAuthProvider, GoogleAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { screenOf, type CancelDeletionResult, type DeletionInput, type ErrorReportInput, type ReportResult, type RequestDeletionResult } from "@shelvx/shared";
import { version } from "../../package.json";
import { auth, functions } from "../firebase";
import { flushWrites } from "../households/householdsApi";

const call = async <I, O>(name: string, input: I): Promise<O> => (await httpsCallable<I, O>(functions, name)(input)).data;

/** Whether the person can confirm with a password; otherwise they signed up with Google. */
export const hasPassword = (): boolean => auth.currentUser?.providerData.some((p) => p.providerId === "password") ?? false;

/** Signs in again, with the password or (`null`) in a Google window. The server asks for this before a deletion. */
export async function reauthenticate(password: string | null): Promise<void> {
  const user = auth.currentUser!;
  if (password === null) await reauthenticateWithPopup(user, new GoogleAuthProvider());
  else await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email!, password));
}

/** Asks to delete. An account loses access at once, so its unsynced changes are sent first (they would be refused later). */
export async function requestDeletion(input: DeletionInput): Promise<RequestDeletionResult> {
  if (input.type === "account") await flushWrites();
  return call("requestDeletion", input);
}
/** Withdraws a waiting request. */
export const cancelDeletion = (input: DeletionInput) => call<DeletionInput, CancelDeletionResult>("cancelDeletion", input);

/** Sends a report about the current screen. Without a signed-in person nothing is sent (`received` all the same). */
export async function sendReport(code: string, note = "", path = window.location.pathname): Promise<ReportResult> {
  if (!auth.currentUser) return { status: "received" };
  return call<ErrorReportInput, ReportResult>("reportError", { code, note, screen: screenOf(path), appVersion: version, device: navigator.userAgent.slice(0, 300) });
}
