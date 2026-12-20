/** Pure rules for deciding how a device syncs one collection. */

/** `cursorMs`: newest server `updatedAt` seen. `lastSyncMs`: device time of the last completed server sync. */
export interface SyncState { cursorMs: number; lastSyncMs: number }

const DAY_MS = 86_400_000;
/** A device that has not synced for longer than this reloads everything. */
export const FULL_SYNC_AFTER_MS = 30 * DAY_MS;
/** Overlap before the cursor, so a write that committed slightly late is not missed. */
export const OVERLAP_MS = 60_000;

/** Full sync with no state or after 30 days, otherwise a delta from the cursor minus 60 seconds. */
export function chooseSync(state: SyncState | null, nowMs: number): { mode: "full" } | { mode: "delta"; sinceMs: number } {
  if (!state || nowMs - state.lastSyncMs > FULL_SYNC_AFTER_MS) return { mode: "full" };
  return { mode: "delta", sinceMs: state.cursorMs - OVERLAP_MS };
}

/** New state after a completed server snapshot: the cursor only moves forward; `lastSyncMs` is now. */
export function advance(state: SyncState | null, serverUpdatedMs: readonly number[], nowMs: number): SyncState {
  return { cursorMs: Math.max(state?.cursorMs ?? 0, ...serverUpdatedMs), lastSyncMs: nowMs };
}
