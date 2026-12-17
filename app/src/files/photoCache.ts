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

/** The cached photo for a storage path, or null. */
export async function cachedPhoto(path: string): Promise<Blob | null> {
  try {
    if (!available()) return null;
    const hit = await (await caches.open(PHOTO_CACHE)).match(key(path));
    return hit ? await hit.blob() : null;
  } catch { return null; }
}

/** Stores a photo and drops the oldest ones beyond the limit. */
export async function cachePhoto(path: string, blob: Blob): Promise<void> {
  try {
    if (!available()) return;
    const cache = await caches.open(PHOTO_CACHE);
    await cache.put(key(path), new Response(await blob.arrayBuffer(), { headers: { "Content-Type": blob.type || "image/jpeg" } }));
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - PHOTO_CACHE_LIMIT))) await cache.delete(old);
  } catch { /* the photo is simply fetched again next time */ }
}

/** Deletes every cached photo (sign-out on a shared device). */
export async function clearPhotoCache(): Promise<void> {
  try { if (available()) await caches.delete(PHOTO_CACHE); } catch { /* retried by the wipe flag at next start */ }
}
