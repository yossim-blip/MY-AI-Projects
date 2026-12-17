import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { collectionGroup, doc, getDoc, onSnapshot, query, waitForPendingWrites, where } from "firebase/firestore";
import { db } from "../firebase";
import { localHouseholds } from "../inventory/bootWipe";
import { wipeLocalData } from "../inventory/localData";
import { useSession } from "../session/SessionProvider";

/** A household the person belongs to. */
export interface HouseholdEntry { id: string; name: string }
const Ctx = createContext<HouseholdEntry[]>([]);

/**
 * Watches the person's own memberships. Provides the list for switching, and enforces lost access on the device:
 * when the server confirms that a household with data here is no longer theirs (removed, or left on another device),
 * the local copy is wiped and the app starts again. Must be rendered inside a ready session.
 */
export function HouseholdsProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const uid = session.status === "ready" ? session.uid : null;
  const activeId = session.status === "ready" ? session.profile.activeHouseholdId : null;
  const activeName = session.status === "ready" ? session.household.name : "";
  const [ids, setIds] = useState<string[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());

  useEffect(() => {
    if (!uid) return;
    let wiping = false;
    const wipeLost = async (mine: string[]) => {
      if (wiping || localHouseholds(uid).every((h) => mine.includes(h))) return;
      wiping = true;
      await waitForPendingWrites(db); // edits made in other households must not be lost with the copy
      await wipeLocalData();
      window.location.replace("/"); // the open page may belong to the lost household
    };
    const mine = query(collectionGroup(db, "members"), where("uid", "==", uid));
    // Metadata changes are included to learn when a cached list is confirmed by the server.
    return onSnapshot(mine, { includeMetadataChanges: true }, (s) => {
      const list = s.docs.map((d) => d.ref.parent.parent!.id);
      setIds(list);
      if (!s.metadata.fromCache) void wipeLost(list);
    }, () => { /* the list stays as it was; access itself is enforced by the server */ });
  }, [uid]);

  useEffect(() => {
    for (const id of ids) {
      if (id === activeId || asked.current.has(id)) continue;
      asked.current.add(id);
      getDoc(doc(db, `households/${id}`)).then(
        (d) => setNames((n) => ({ ...n, [id]: d.get("name") as string })),
        () => { asked.current.delete(id); },
      );
    }
  }, [ids, activeId]);

  const list = useMemo<HouseholdEntry[]>(() => {
    if (!activeId) return [];
    const all = ids.includes(activeId) ? ids : [activeId, ...ids];
    return all.map((id) => ({ id, name: id === activeId ? activeName : names[id] ?? "…" }));
  }, [ids, activeId, activeName, names]);

  return <Ctx.Provider value={list}>{children}</Ctx.Provider>;
}

/** The households the person belongs to, the open one included. */
export const useHouseholds = (): HouseholdEntry[] => useContext(Ctx);
