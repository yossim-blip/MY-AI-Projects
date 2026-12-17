import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PHOTO_CACHE, PHOTO_CACHE_LIMIT, cachePhoto, cachedPhoto, clearPhotoCache, photoEpoch } from "./photoCache";

/** Minimal Cache Storage double (insertion-ordered, like the real one). */
function installFakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const urlOf = (r: string | { url: string }) => (typeof r === "string" ? r : r.url);
  const open = async (name: string) => {
    const map = stores.get(name) ?? stores.set(name, new Map()).get(name)!;
    return {
      put: async (req: string, res: Response) => { map.delete(urlOf(req)); map.set(urlOf(req), res); },
      match: async (req: string) => map.get(urlOf(req))?.clone(),
      delete: async (req: string | { url: string }) => map.delete(urlOf(req)),
      keys: async () => [...map.keys()].map((url) => ({ url })),
    };
  };
  vi.stubGlobal("caches", { open, delete: async (name: string) => stores.delete(name) });
  return stores;
}
const photo = (n: number) => new Blob([new Uint8Array(n)], { type: "image/jpeg" });

afterEach(() => vi.unstubAllGlobals());

describe("with Cache Storage", () => {
  let stores: ReturnType<typeof installFakeCaches>;
  beforeEach(() => { stores = installFakeCaches(); });

  test("a stored photo comes back with its bytes and type", async () => {
    await cachePhoto("households/h1/items/i1/f1", photo(300), photoEpoch());
    const out = await cachedPhoto("households/h1/items/i1/f1");
    expect(out?.size).toBe(300);
    expect(out?.type).toBe("image/jpeg");
  });
  test("a photo that was never stored is null", async () => expect(await cachedPhoto("households/h1/items/i1/nope")).toBeNull());
  test("beyond the limit the oldest photos are dropped", async () => {
    for (let i = 0; i < PHOTO_CACHE_LIMIT + 5; i++) await cachePhoto(`households/h1/items/i1/f${i}`, photo(1), photoEpoch());
    expect(stores.get(PHOTO_CACHE)!.size).toBe(PHOTO_CACHE_LIMIT);
    expect(await cachedPhoto("households/h1/items/i1/f0")).toBeNull();
    expect(await cachedPhoto("households/h1/items/i1/f4")).toBeNull();
    expect(await cachedPhoto("households/h1/items/i1/f5")).not.toBeNull();
    expect(await cachedPhoto(`households/h1/items/i1/f${PHOTO_CACHE_LIMIT + 4}`)).not.toBeNull();
  });
  test("after clear nothing is found", async () => {
    await cachePhoto("households/h1/items/i1/f1", photo(10), photoEpoch());
    await clearPhotoCache();
    expect(stores.has(PHOTO_CACHE)).toBe(false); // checked first: looking a photo up opens the cache again
    expect(await cachedPhoto("households/h1/items/i1/f1")).toBeNull();
  });
  test("a storage failure (for example quota) is swallowed", async () => {
    vi.stubGlobal("caches", { open: async () => { throw new Error("quota"); }, delete: async () => { throw new Error("x"); } });
    await expect(cachePhoto("p", photo(1), photoEpoch())).resolves.toBeUndefined();
    await expect(cachedPhoto("p")).resolves.toBeNull();
    await expect(clearPhotoCache()).resolves.toBe(false); // the caller keeps the wipe flag and tries again
  });
  test("a photo whose download began before a wipe is not stored after it (another tab, or a household just left)", async () => {
    const epoch = photoEpoch();
    await clearPhotoCache();
    await cachePhoto("households/h1/items/i1/f1", photo(10), epoch);
    expect(await cachedPhoto("households/h1/items/i1/f1")).toBeNull();
    await cachePhoto("households/h1/items/i1/f1", photo(10), photoEpoch());
    expect(await cachedPhoto("households/h1/items/i1/f1")).not.toBeNull();
  });
});

test("a browser without Cache Storage still works: every function is a safe no-op", async () => {
  vi.stubGlobal("caches", undefined);
  await expect(cachePhoto("p", photo(1), photoEpoch())).resolves.toBeUndefined();
  await expect(cachedPhoto("p")).resolves.toBeNull();
  await expect(clearPhotoCache()).resolves.toBe(true);
});
