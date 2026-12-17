import { httpsCallable } from "firebase/functions";
import type { AdminAction, AdminActions } from "@shelvx/shared";
import { functions } from "../firebase";

/** Runs an administrator action. Deleting files can take minutes, so the answer is awaited for as long as the server may work. */
export async function adminCall<A extends AdminAction>(action: A, input: AdminActions[A]["in"]): Promise<AdminActions[A]["out"]> {
  const call = httpsCallable<object, AdminActions[A]["out"]>(functions, "admin", { timeout: 540_000 });
  return (await call({ ...input, action })).data;
}
