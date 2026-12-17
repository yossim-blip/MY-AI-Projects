import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { collection, onSnapshot, type QueryDocumentSnapshot, type Timestamp } from "firebase/firestore";
import { buildTree, todayIn, type ItemDoc, type LocationDoc, type LocationTree } from "@shelvx/shared";
import { db } from "../firebase";
import { useSession } from "../session/SessionProvider";
import { reportFailure } from "../account/ErrorReporter";
import { errorCode } from "../auth/authErrors";
import { startSync } from "./sync";
import type { WriteContext } from "./inventoryApi";

/** A document plus its id and whether a local write is still waiting for the server. */
export type WithId<D> = D & { id: string; pending: boolean };
export type ItemRow = WithId<ItemDoc<Timestamp>>;
export type LocationRow = WithId<LocationDoc<Timestamp>>;

interface Inventory {
  loaded: boolean; items: ItemRow[]; trash: ItemRow[]; locations: LocationRow[]; tree: LocationTree;
  today: string; pendingCount: number; writeError: string | null; // Firebase error code, translated by SyncStatus
}
interface Api extends Inventory { write: WriteContext; clearWriteError(): void }
const Ctx = createContext<Api | null>(null);

const rows = <D,>(docs: QueryDocumentSnapshot[]): WithId<D>[] =>
  docs.map((d) => ({ ...(d.data({ serverTimestamps: "estimate" }) as D), id: d.id, pending: d.metadata.hasPendingWrites }));

/**
 * Live inventory of the active household. Reads only from the device cache (`source: "cache"`, no server
 * reads); `startSync` keeps that cache current. Must be rendered inside a ready session.
 */
export function InventoryProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const ready = session.status === "ready" ? session : null;
  const uid = ready?.uid ?? null;
  const hid = ready?.profile.activeHouseholdId ?? null;
  const timeZone = ready?.household.timeZone ?? "UTC";

  const [allItems, setAllItems] = useState<ItemRow[] | null>(null);
  const [locations, setLocations] = useState<LocationRow[] | null>(null);
  const [synced, setSynced] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [today, setToday] = useState(() => todayIn(timeZone, new Date()));

  useEffect(() => {
    const tick = () => setToday(todayIn(timeZone, new Date()));
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [timeZone]);

  useEffect(() => {
    if (!uid || !hid) return;
    setAllItems(null); setLocations(null); setSynced(false);
    const opts = { source: "cache", includeMetadataChanges: true } as const;
    const onErr = (e: Error) => setWriteError(errorCode(e) || "unknown");
    const stopItems = onSnapshot(collection(db, `households/${hid}/items`), opts, (s) => setAllItems(rows<ItemDoc<Timestamp>>(s.docs)), onErr);
    const stopLocs = onSnapshot(collection(db, `households/${hid}/locations`), opts, (s) => setLocations(rows<LocationDoc<Timestamp>>(s.docs)), onErr);
    const done = new Set<string>();
    const stopSync = startSync(uid, hid, onErr, (c) => { done.add(c); if (done.size === 2) setSynced(true); });
    return () => { stopItems(); stopLocs(); stopSync(); };
  }, [uid, hid]);

  const api = useMemo<Api | null>(() => {
    if (!uid || !hid) return null;
    const live = (allItems ?? []).filter((i) => i.deletedAt === null);
    const trash = (allItems ?? []).filter((i) => i.deletedAt !== null);
    const locs = (locations ?? []).filter((l) => l.deletedAt === null);
    const tree = buildTree(locs.map((l) => ({ id: l.id, name: l.name, kind: l.kind, parentId: l.parentId })));
    const pendingCount = (allItems ?? []).filter((i) => i.pending).length + (locations ?? []).filter((l) => l.pending).length;
    return {
      loaded: allItems !== null && locations !== null && (synced || !navigator.onLine),
      items: live, trash, locations: locs, tree, today, pendingCount, writeError,
      write: { uid, householdId: hid, onError: (e) => { setWriteError(errorCode(e) || "unknown"); reportFailure(e); } },
      clearWriteError: () => setWriteError(null),
    };
  }, [uid, hid, allItems, locations, synced, today, writeError]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

function useApi(): Api {
  const v = useContext(Ctx);
  if (!v) throw new Error("useInventory must be used inside InventoryProvider with a ready session");
  return v;
}

/** The household's items, trash, locations and sync state. */
export function useInventory(): Inventory {
  const { write: _w, clearWriteError: _c, ...inventory } = useApi();
  return inventory;
}
/** Context for the functions in `inventoryApi`; errors appear in `useInventory().writeError`. */
export function useWriteContext(): WriteContext { return useApi().write; }
/** Dismisses the current write error. */
export function useClearWriteError(): () => void { return useApi().clearWriteError; }
