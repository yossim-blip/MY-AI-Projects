import { useEffect, useRef } from "react";
import type { WriteContext } from "../inventory/inventoryApi";
import { FileError } from "./prepareFile";

/** Whether the component is still on screen (a ref, so async code can ask after an await). */
export function useMounted(): { current: boolean } {
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return mounted;
}

/**
 * Reports a file failure the screen can no longer show (the user left the page) through the global alert.
 * The code is prefixed so `SyncStatus` can tell it from a Firestore code.
 */
export function reportLate(ctx: WriteContext, e: unknown): void {
  const code = e instanceof FileError ? e.code : "unknown";
  ctx.onError(Object.assign(new Error(`file ${code}`), { code: `file-${code}` }));
}
