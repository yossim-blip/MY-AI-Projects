import { useEffect, useState } from "react";
import { auth } from "../firebase";

/** Whether this person may see the administration screens. The server checks every action by itself. */
export function useIsAdmin(): boolean | null {
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const done = (v: boolean) => { if (alive) setAdmin(v); };
    if (!auth.currentUser) done(false);
    else auth.currentUser.getIdTokenResult().then((r) => done(r.claims.admin === true), () => done(false));
    return () => { alive = false; };
  }, []);
  return admin;
}
