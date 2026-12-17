/**
 * Photos already viewed on this device, kept in Cache Storage so they show without a network. No Firebase import:
 * `bootWipe.ts` uses `clearPhotoCache` at start-up. Every function is safe where Cache Storage is missing or
 * fails (private mode, quota): the app then simply fetches the photo again.
 */
export const PHOTO_CACHE = "shelvx-photos";
/** At most this many photos are kept; the oldest go first. */
export const PHOTO_CACHE_LIMIT = 200;

const key = (path: string) => `/__photo/${path}`;
const available = () => typeof caches !== "undefined" && caches !== null;

const EPOCH_KEY = "shelvx.photoEpoch";
/**
 * Changes at every wipe, in all tabs. Take it before a download and pass it to `cachePhoto`, so a photo that was on
 * its way when the cache was wiped is not stored afterwards.
 */
export const photoEpoch = (): string => localStorage.getItem(EPOCH_KEY) ?? "";

/** The cached photo for a storage path, or null. */
export async function cachedPhoto(path: string): Promise<Blob | null> {
  try {
    if (!available()) return null;
    const hit = await (await caches.open(PHOTO_CACHE)).match(key(path));
    return hit ? await hit.blob() : null;
  } catch { return null; }
}

/** Stores a photo, unless the cache was wiped since `epoch`, and drops the oldest ones beyond the limit. */
export async function cachePhoto(path: string, blob: Blob, epoch: string): Promise<void> {
  try {
    if (!available()) return;
    const body = await blob.arrayBuffer();
    if (photoEpoch() !== epoch) return;
    const cache = await caches.open(PHOTO_CACHE);
    await cache.put(key(path), new Response(body, { headers: { "Content-Type": blob.type || "image/jpeg" } }));
    if (photoEpoch() !== epoch) { await caches.delete(PHOTO_CACHE); return; } // wiped while it was being written
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - PHOTO_CACHE_LIMIT))) await cache.delete(old);
  } catch { /* the photo is simply fetched again next time */ }
}

/**
 * Deletes every cached photo (sign-out, leaving or switching a household). False when the browser failed to delete
 * them: callers that must not leave photos behind keep the wipe flag, and the next start tries again.
 */
export async function clearPhotoCache(): Promise<boolean> {
  try {
    localStorage.setItem(EPOCH_KEY, crypto.randomUUID());
    if (available()) await caches.delete(PHOTO_CACHE);
    return true;
  } catch { return false; }
}
