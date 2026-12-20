import { useEffect, useState } from "react";
import type { FileRef } from "@shelvx/shared";
import { errorCode } from "../auth/authErrors";
import { readFile } from "./filesApi";
import { cachePhoto, cachedPhoto, photoEpoch } from "./photoCache";

export type FileUrl =
  | { status: "loading" } | { status: "ready"; url: string } | { status: "offline" } | { status: "missing" } | { status: "error" };

/**
 * An object URL for an item's photo. A photo already viewed on this device comes from the device cache; otherwise
 * it is downloaded (and kept for offline use). Offline and never viewed gives `offline`, and the photo loads by
 * itself when the connection returns. The URL is revoked when the photo changes or the screen closes.
 */
export function usePhotoUrl(file: FileRef | null): FileUrl {
  const path = file?.path ?? null;
  const contentType = file?.contentType ?? "image/jpeg";
  const [state, setState] = useState<FileUrl>({ status: path ? "loading" : "missing" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!path) { setState({ status: "missing" }); return; }
    let alive = true;
    let url: string | null = null;
    const show = (blob: Blob) => { url = URL.createObjectURL(blob); setState({ status: "ready", url }); };
    setState({ status: "loading" });
    void (async () => {
      const hit = await cachedPhoto(path);
      if (!alive) return;
      if (hit) return show(hit);
      if (!navigator.onLine) return setState({ status: "offline" });
      const epoch = photoEpoch();
      try {
        const blob = await readFile({ path, contentType });
        if (!alive) return;
        void cachePhoto(path, blob, epoch);
        show(blob);
      } catch (e) {
        if (!alive) return;
        if (errorCode(e) === "storage/object-not-found") setState({ status: "missing" });
        else setState({ status: navigator.onLine ? "error" : "offline" });
      }
    })();
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [path, contentType, attempt]);

  const waiting = state.status === "offline" || state.status === "error";
  useEffect(() => {
    if (!waiting) return;
    const retry = () => setAttempt((n) => n + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [waiting]);

  return state;
}
