import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { FileRef } from "@shelvx/shared";

const m = vi.hoisted(() => ({ readFile: vi.fn(), cached: vi.fn(), cache: vi.fn() }));
vi.mock("./filesApi", () => ({ readFile: m.readFile }));
vi.mock("./photoCache", () => ({ cachedPhoto: m.cached, cachePhoto: m.cache, photoEpoch: () => "0" }));
import { usePhotoUrl } from "./useFileUrl";

const ref: FileRef = { path: "households/h1/items/i1/f1", contentType: "image/jpeg", size: 5, originalName: "a.jpg" };
const blob = new Blob(["x"], { type: "image/jpeg" });
let online = true;

beforeEach(() => {
  [m.readFile, m.cached, m.cache].forEach((f) => f.mockReset());
  m.cached.mockResolvedValue(null);
  m.cache.mockResolvedValue(undefined);
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:${++n}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

test("a photo already on the device is shown without a network read", async () => {
  m.cached.mockResolvedValue(blob);
  const { result } = renderHook(() => usePhotoUrl(ref));
  await waitFor(() => expect(result.current).toEqual({ status: "ready", url: "blob:1" }));
  expect(m.readFile).not.toHaveBeenCalled();
});
test("an unseen photo is fetched, kept for offline use and shown", async () => {
  m.readFile.mockResolvedValue(blob);
  const { result } = renderHook(() => usePhotoUrl(ref));
  expect(result.current.status).toBe("loading");
  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(m.cache).toHaveBeenCalledWith(ref.path, blob, "0");
});
test("offline and never viewed: 'offline', and it loads by itself when the connection returns", async () => {
  online = false;
  m.readFile.mockResolvedValue(blob);
  const { result } = renderHook(() => usePhotoUrl(ref));
  await waitFor(() => expect(result.current.status).toBe("offline"));
  expect(m.readFile).not.toHaveBeenCalled();
  online = true;
  act(() => { window.dispatchEvent(new Event("online")); });
  await waitFor(() => expect(result.current.status).toBe("ready"));
});
test("a file that no longer exists is 'missing'; any other failure is 'error'", async () => {
  m.readFile.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "storage/object-not-found" }));
  const a = renderHook(() => usePhotoUrl(ref));
  await waitFor(() => expect(a.result.current.status).toBe("missing"));
  m.readFile.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "storage/unknown" }));
  const b = renderHook(() => usePhotoUrl(ref));
  await waitFor(() => expect(b.result.current.status).toBe("error"));
});
test("no FileRef is 'missing'; unmounting revokes the object URL", async () => {
  expect(renderHook(() => usePhotoUrl(null)).result.current.status).toBe("missing");
  m.cached.mockResolvedValue(blob);
  const { result, unmount } = renderHook(() => usePhotoUrl(ref));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:1");
});
