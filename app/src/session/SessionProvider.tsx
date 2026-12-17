import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onAuthStateChanged, signOut as fbSignOut, type User } from "firebase/auth";
import { auth } from "../firebase";
import { setLocale } from "../i18n";
import { armWipe, disarmWipe } from "../inventory/bootWipe";
import { hasPendingChanges, wipeLocalData } from "../inventory/localData";
import { refreshAuth, runSetup, watchReady, type HouseholdDoc, type Profile } from "./bootstrapClient";

export type Session =
  | { status: "loading" } | { status: "signed_out" }
  | { status: "not_invited"; email: string } | { status: "verify_email"; email: string; stillUnverified: boolean } | { status: "setup_error" }
  | { status: "ready"; uid: string; email: string; emailVerified: boolean; profile: Profile; household: HouseholdDoc };

interface SessionApi { session: Session; retrySetup(): Promise<void>; 
  /**
   * Signs out and removes this device's inventory data, then reloads. Without `discardPending`, returns
   * `has_pending` (and does nothing) when changes have not reached the server yet.
   */
  signOut(options?: { discardPending?: boolean }): Promise<"signed_out" | "has_pending"> }
const Ctx = createContext<SessionApi | null>(null);

/** Tracks auth state, runs server setup for signed-in users and exposes the resulting session. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ status: "loading" });
  const userRef = useRef<User | null>(null);
  const signingOut = useRef(false); // this tab runs the sign-out itself and reloads when its wipe is done

  const setup = useCallback(async (user: User, isRetry = false) => {
    setSession({ status: "loading" });
    try {
      const out = await runSetup(user);
      if (userRef.current?.uid !== user.uid) return; // signed out or switched meanwhile
      if (out.status !== "ready") {
        const email = user.email ?? "";
        setSession(out.status === "verify_email"
          ? { status: out.status, email, stillUnverified: isRetry }
          : { status: out.status, email });
        return;
      }
      await setLocale(out.profile.locale);
      setSession({
        status: "ready", uid: user.uid, email: user.email ?? "", emailVerified: user.emailVerified,
        profile: out.profile, household: out.household,
      });
    } catch {
      if (userRef.current?.uid === user.uid) setSession({ status: "setup_error" });
    }
  }, []);

  useEffect(() => onAuthStateChanged(auth, (user) => {
    const hadUser = userRef.current !== null;
    userRef.current = user;
    // Signing out in another tab wipes the shared device cache, which terminates this tab's Firestore client; reload to start clean.
    if (!user && hadUser && !signingOut.current) { window.location.reload(); return; }
    if (!user) setSession({ status: "signed_out" });
    else void setup(user);
  }), [setup]);

  const uid = session.status === "ready" ? session.uid : null;
  const hid = session.status === "ready" ? session.profile.activeHouseholdId : null;
  useEffect(() => {
    if (!uid || !hid) return;
    return watchReady(
      uid, hid,
      (profile) => setSession((s) => (s.status === "ready" ? { ...s, profile } : s)),
      (household) => setSession((s) => (s.status === "ready" ? { ...s, household } : s)),
    );
  }, [uid, hid]);

  const api = useMemo<SessionApi>(() => ({
    session,
    retrySetup: async () => {
      const user = userRef.current;
      if (!user) return;
      try { await refreshAuth(user); } catch { /* offline: setup below reports the failure */ }
      await setup(user, true);
    },
    signOut: async (options) => {
      if (!options?.discardPending && session.status === "ready" && await hasPendingChanges(session.profile.activeHouseholdId, session.uid)) return "has_pending";
      signingOut.current = true;
      armWipe(); // so that closing the app before the wipe completes cannot leave this user's data for the next one
      try { await fbSignOut(auth); } catch (e) { signingOut.current = false; disarmWipe(); throw e; }
      await wipeLocalData();
      window.location.reload();
      return "signed_out";
    },
  }), [session, setup]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** Current session plus `retrySetup` and `signOut` actions. */
export function useSession(): SessionApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession must be used inside SessionProvider");
  return v;
}
