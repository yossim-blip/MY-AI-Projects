import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { collectionGroup, doc, getDoc, onSnapshot, query, waitForPendingWrites, where, type DocumentSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import { localHouseholds, restartAndWipe } from "../inventory/bootWipe";
import { hasPendingChanges } from "../inventory/localData";
import { useSession } from "../session/SessionProvider";

/** A household the person belongs to. Someone else's carries its owner's name: most are still called "My home". */
export interface HouseholdEntry { id: string; name: string }
const Ctx = createContext<HouseholdEntry[]>([]);

/**
 * Watches the person's own memberships. Provides the list for switching, and enforces lost access on the device:
 * when the server confirms that a household with data here is no longer theirs (removed, or left on another device),
 * the local copy is wiped and the app starts again, in every tab. Must be rendered inside a ready session.
 */
export function HouseholdsProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const uid = session.status === "ready" ? session.uid : null;
  const activeId = session.status === "ready" ? session.profile.activeHouseholdId : null;
  const activeName = session.status === "ready" ? session.household.name : "";
  const [ids, setIds] = useState<string[]>([]);
  const activeOwner = session.status === "ready" ? session.household.ownerUid : null;
  const [homes, setHomes] = useState<Record<string, { name: string; ownerUid: string }>>({});
  const [owners, setOwners] = useState<Record<string, string>>({}); // `${householdId}/${ownerUid}` -> display name
  const asked = useRef(new Set<string>());
  const openId = useRef(activeId);
  openId.current = activeId;

  useEffect(() => {
    if (!uid) return;
    let wiping = false;
    const wipeLost = async (mine: string[]) => {
      if (wiping || localHouseholds(uid).every((h) => mine.includes(h))) return;
      wiping = true;
      try {
        // Edits in other households must not be lost with the copy, including ones made while waiting.
        do await waitForPendingWrites(db); while (await hasPendingChanges(openId.current ?? "", uid));
        restartAndWipe();
      } catch { window.location.replace("/"); } // another tab closed the database: the next start looks again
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
    if (!uid || ids.length < 2) return; // names matter only for choosing
    /** One read per document; a failed one is tried again at the next change. */
    const once = (path: string, use: (d: DocumentSnapshot) => void) => {
      if (asked.current.has(path)) return;
      asked.current.add(path);
      getDoc(doc(db, path)).then(use, () => { asked.current.delete(path); });
    };
    for (const id of ids) {
      if (id !== activeId) once(`households/${id}`, (d) => setHomes((h) => ({ ...h, [id]: { name: d.get("name") as string, ownerUid: d.get("ownerUid") as string } })));
      const owner = id === activeId ? activeOwner : homes[id]?.ownerUid;
      if (owner && owner !== uid) once(`households/${id}/members/${owner}`, (d) => setOwners((o) => ({ ...o, [`${id}/${owner}`]: d.get("displayName") as string })));
    }
  }, [uid, ids, activeId, activeOwner, homes]);

  const list = useMemo<HouseholdEntry[]>(() => {
    if (!activeId) return [];
    const all = ids.includes(activeId) ? ids : [activeId, ...ids];
    return all.map((id) => {
      const home = id === activeId ? { name: activeName, ownerUid: activeOwner } : homes[id];
      const owner = home && owners[`${id}/${home.ownerUid}`];
      return { id, name: !home ? "…" : owner ? `${home.name} (${owner})` : home.name };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [ids, activeId, activeName, activeOwner, homes, owners]);

  return <Ctx.Provider value={list}>{children}</Ctx.Provider>;
}

/** The households the person belongs to, the open one included. */
export const useHouseholds = (): HouseholdEntry[] => useContext(Ctx);
