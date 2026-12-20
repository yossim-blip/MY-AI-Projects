/**
 * Keeps the device cache of one household's inventory current at low read cost.
 * The UI reads only from the cache (see InventoryProvider). This module feeds the cache from the server:
 *  - delta: a listener on `updatedAt > cursor - 60 s`, so a repeat launch reads only changed records;
 *  - full: an unfiltered listener until the server has answered, when there is no cursor, the last sync
 *    was over 30 days ago, or the cache and server counts differ (cache cleared or evicted).
 * The cursor is the newest server `updatedAt` seen, kept per user, household and collection in localStorage.
 */
import {
  collection, getCountFromServer, getDocsFromCache, onSnapshot, query, Timestamp, where,
  type CollectionReference, type QuerySnapshot, type Unsubscribe,
} from "firebase/firestore";
import { db } from "../firebase";
import { advance, chooseSync, type SyncState } from "./syncPolicy";

const COLLECTIONS = ["items", "locations"] as const;
type CollectionName = (typeof COLLECTIONS)[number];

const keyOf = (uid: string, hid: string, c: CollectionName) => `shelvx.sync.${uid}.${hid}.${c}`;

function load(key: string): SyncState | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<SyncState> | null;
    return v && Number.isFinite(v.cursorMs) && Number.isFinite(v.lastSyncMs) ? (v as SyncState) : null;
  } catch { return null; }
}
const save = (key: string, s: SyncState) => { try { localStorage.setItem(key, JSON.stringify(s)); } catch { /* storage full or blocked */ } };

/** Counters for tests, exposed as `window.__shelvxSync` only when emulators are enabled. */
const stats = { fullSyncs: 0, serverDocs: 0 };
if (import.meta.env.VITE_USE_EMULATORS === "true") (window as unknown as { __shelvxSync: typeof stats }).__shelvxSync = stats;

/** Server `updatedAt` (ms) of the documents that no local write is waiting on. */
function confirmedTimes(snap: QuerySnapshot): number[] {
  const out: number[] = [];
  for (const d of snap.docs) {
    const t = d.get("updatedAt");
    if (!d.metadata.hasPendingWrites && t instanceof Timestamp) out.push(t.toMillis());
  }
  return out;
}

function syncCollection(
  uid: string, hid: string, name: CollectionName, onError: (e: Error) => void, onSynced: () => void,
): Unsubscribe {
  const ref: CollectionReference = collection(db, `households/${hid}/${name}`);
  const key = keyOf(uid, hid, name);
  let stopServer: Unsubscribe = () => {};
  let stopped = false;
  let verifyAgain = false; // the last count check could not reach the server
  const fail = (e: Error) => { if (!stopped) onError(e); };

  /** Runs one server listener. `full` ends once the server answered, then hands over to a delta listener. */
  function listen(plan: { mode: "full" } | { mode: "delta"; sinceMs: number }, verifyCount: boolean) {
    if (plan.mode === "full") stats.fullSyncs++;
    const q = plan.mode === "full" ? ref : query(ref, where("updatedAt", ">", Timestamp.fromMillis(plan.sinceMs)));
    let first = true;
    stopServer = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
      if (snap.metadata.fromCache) return;
      stats.serverDocs += first ? snap.size : snap.docChanges().length;
      const firstServer = first;
      first = false;
      save(key, advance(load(key), confirmedTimes(snap), Date.now()));
      if (!firstServer) return;
      onSynced();
      if (plan.mode === "full") { // the full listener has done its job: continue as a delta from the new cursor
        stopServer();
        if (!stopped) listen(chooseSync(load(key), Date.now()), false);
      } else if (verifyCount) void verify();
    }, (e) => fail(e));
  }

  /** Cache cleared or evicted while the cursor survived: counts differ, so reload everything once. */
  async function verify() {
    try {
      const cached = await getDocsFromCache(ref);
      if (cached.docs.some((d) => d.metadata.hasPendingWrites)) return; // local creates make the counts differ legitimately
      const server = (await getCountFromServer(ref)).data().count;
      verifyAgain = false;
      if (stopped || server === cached.size) return;
      stopServer();
      listen({ mode: "full" }, false);
    } catch { verifyAgain = true; } // offline or transient: retried when the connection returns
  }
  const retry = () => { if (verifyAgain && !stopped) void verify(); };
  window.addEventListener("online", retry);

  /**
   * A surviving cursor is only trusted while the cache still holds documents. If the cache is empty the cursor is
   * dropped, so the full listener runs and the UI waits for it instead of showing an empty inventory.
   */
  void (async () => {
    let trusted = load(key) !== null;
    if (trusted) {
      try { if ((await getDocsFromCache(ref)).empty) { localStorage.removeItem(key); trusted = false; } } catch { trusted = false; }
    }
    if (stopped) return;
    if (trusted) onSynced(); // the cache is usable right away; the delta listener only tops it up
    listen(chooseSync(load(key), Date.now()), trusted);
  })();
  return () => { stopped = true; stopServer(); window.removeEventListener("online", retry); };
}

/**
 * Starts syncing items and locations of a household into the device cache.
 * `onSynced` runs per collection once the cache can be trusted: at once when a cursor and cached documents
 * exist, otherwise when the server has answered for the first time.
 * Returns a function that stops everything.
 */
export function startSync(uid: string, householdId: string, onError: (e: Error) => void, onSynced: (c: CollectionName) => void = () => {}): () => void {
  const stops = COLLECTIONS.map((c) => syncCollection(uid, householdId, c, onError, () => onSynced(c)));
  return () => stops.forEach((s) => s());
}
