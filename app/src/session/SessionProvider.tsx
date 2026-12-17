import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onAuthStateChanged, signOut as fbSignOut, type User } from "firebase/auth";
import { auth } from "../firebase";
import { setLocale } from "../i18n";
import { refreshAuth, runSetup, watchReady, type HouseholdDoc, type Profile } from "./bootstrapClient";

export type Session =
  | { status: "loading" } | { status: "signed_out" }
  | { status: "not_invited"; email: string } | { status: "verify_email"; email: string; stillUnverified: boolean } | { status: "setup_error" }
  | { status: "ready"; uid: string; email: string; emailVerified: boolean; profile: Profile; household: HouseholdDoc };

interface SessionApi { session: Session; retrySetup(): Promise<void>; signOut(): Promise<void> }
const Ctx = createContext<SessionApi | null>(null);

/** Tracks auth state, runs server setup for signed-in users and exposes the resulting session. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ status: "loading" });
  const userRef = useRef<User | null>(null);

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
    userRef.current = user;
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
    signOut: () => fbSignOut(auth),
  }), [session, setup]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** Current session plus `retrySetup` and `signOut` actions. */
export function useSession(): SessionApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession must be used inside SessionProvider");
  return v;
}
