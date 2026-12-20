import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { FileRef } from "@shelvx/shared";
import { FileError } from "./prepareFile";

type Cb = (s: { bytesTransferred: number; totalBytes: number }) => void;
const m = vi.hoisted(() => ({ upload: vi.fn(), del: vi.fn(), getBlob: vi.fn(), updateDoc: vi.fn(), getDoc: vi.fn(), order: [] as string[] }));
vi.mock("../firebase", () => ({ db: {}, storage: {} }));
vi.mock("firebase/storage", () => ({
  ref: (_s: unknown, path: string) => ({ fullPath: path }),
  uploadBytesResumable: m.upload, deleteObject: m.del, getBlob: m.getBlob,
}));
vi.mock("firebase/firestore", () => ({
  doc: (_d: unknown, path: string) => ({ path }),
  serverTimestamp: () => "SERVER_TIME",
  arrayUnion: (v: unknown) => ({ arrayUnion: v }), arrayRemove: (v: unknown) => ({ arrayRemove: v }),
  updateDoc: m.updateDoc, getDoc: m.getDoc,
}));
import { READ_TIMEOUT_MS, UPLOAD_STALL_MS, addDocument, readFile, removeDocument, removePhoto, setPhoto } from "./filesApi";

const task = (run: (on: { next: Cb; error: (e: unknown) => void; done: () => void }) => void) => ({
  cancel: vi.fn(),
  on(_e: string, next: Cb, error: (e: unknown) => void, done: () => void) { queueMicrotask(() => run({ next, error, done })); },
});
const okTask = (total: number) => task(({ next, done }) => { next({ bytesTransferred: total / 2, totalBytes: total }); next({ bytesTransferred: total, totalBytes: total }); done(); });
const failTask = (code: string) => task(({ error }) => error({ code }));
const hangTask = () => task(() => {});

const onError = vi.fn();
const ctx = { uid: "u1", householdId: "h1", onError };
const prepared = { blob: new Blob([new Uint8Array(1234)]), contentType: "image/jpeg" as const, originalName: "a.jpg" };
const old: FileRef = { path: "households/h1/items/i1/old", contentType: "image/jpeg", size: 10, originalName: "old.jpg" };
const settled = () => new Promise((r) => setTimeout(r, 0));
let uuid = 0;

beforeEach(() => {
  [m.upload, m.del, m.getBlob, m.updateDoc, onError].forEach((f) => f.mockReset());
  m.order.length = 0; uuid = 0;
  vi.stubGlobal("crypto", { randomUUID: () => `uuid${++uuid}` });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  m.upload.mockImplementation(() => { m.order.push("upload"); return okTask(1234); });
  m.updateDoc.mockImplementation(async () => { m.order.push("update"); });
  m.del.mockResolvedValue(undefined);
});

describe("setPhoto", () => {
  test("uploads to a new id with progress, then updates photo, updatedAt and updatedBy", async () => {
    const progress = vi.fn();
    await setPhoto(ctx, "i1", null, prepared, progress);
    const [r, blob, meta] = m.upload.mock.calls[0]!;
    expect(r.fullPath).toBe("households/h1/items/i1/uuid1");
    expect(blob).toBe(prepared.blob);
    expect(meta).toEqual({ contentType: "image/jpeg", cacheControl: "private, no-store" });
    expect(progress.mock.calls.map((c) => c[0])).toEqual([0.5, 1]);
    const [target, changes] = m.updateDoc.mock.calls[0]!;
    expect(target.path).toBe("households/h1/items/i1");
    expect(changes).toEqual({
      photo: { path: "households/h1/items/i1/uuid1", contentType: "image/jpeg", size: 1234, originalName: "a.jpg" },
      updatedAt: "SERVER_TIME", updatedBy: "u1",
    });
    expect(m.order).toEqual(["upload", "update"]);
  });
  test("a second photo gets its own id, never the old one", async () => {
    await setPhoto(ctx, "i1", null, prepared, () => {});
    await setPhoto(ctx, "i1", old, prepared, () => {});
    expect(m.upload.mock.calls.map((c) => c[0].fullPath)).toEqual(["households/h1/items/i1/uuid1", "households/h1/items/i1/uuid2"]);
  });
  test("the replaced photo is deleted only after the server accepted the update", async () => {
    let accept!: () => void;
    m.updateDoc.mockReturnValue(new Promise<void>((r) => { accept = r; }));
    await setPhoto(ctx, "i1", old, prepared, () => {});
    await settled();
    expect(m.del).not.toHaveBeenCalled();
    accept();
    await vi.waitFor(() => expect(m.del).toHaveBeenCalledTimes(1));
    expect(m.del.mock.calls[0]![0].fullPath).toBe(old.path);
  });
  test("resolves once the item update has started, without waiting for it", async () => {
    m.updateDoc.mockReturnValue(new Promise(() => {}));
    await expect(setPhoto(ctx, "i1", null, prepared, () => {})).resolves.toBeUndefined();
  });
  test("a rejected item update deletes the uploaded file and reaches ctx.onError", async () => {
    m.updateDoc.mockRejectedValue(Object.assign(new Error("denied"), { code: "permission-denied" }));
    await setPhoto(ctx, "i1", old, prepared, () => {});
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "denied" })));
    expect(m.del.mock.calls.map((c) => c[0].fullPath)).toEqual(["households/h1/items/i1/uuid1"]); // the new file, not the old photo
  });
});

describe("documents", () => {
  test("addDocument uses arrayUnion with the new FileRef", async () => {
    await addDocument(ctx, "i1", { ...prepared, contentType: "application/pdf", originalName: "w.pdf" }, () => {});
    expect(m.updateDoc.mock.calls[0]![1]).toEqual({
      documents: { arrayUnion: { path: "households/h1/items/i1/uuid1", contentType: "application/pdf", size: 1234, originalName: "w.pdf" } },
      updatedAt: "SERVER_TIME", updatedBy: "u1",
    });
  });
  test("a rejected add (for example a sixth document) deletes the new file", async () => {
    m.updateDoc.mockRejectedValue(new Error("denied"));
    await addDocument(ctx, "i1", prepared, () => {});
    await vi.waitFor(() => expect(m.del).toHaveBeenCalledTimes(1));
    expect(onError).toHaveBeenCalled();
  });
  test("removeDocument uses arrayRemove and deletes the file after the update", async () => {
    removeDocument(ctx, "i1", old);
    expect(m.updateDoc.mock.calls[0]![1]).toEqual({ documents: { arrayRemove: old }, updatedAt: "SERVER_TIME", updatedBy: "u1" });
    await vi.waitFor(() => expect(m.del).toHaveBeenCalledTimes(1));
    expect(m.del.mock.calls[0]![0].fullPath).toBe(old.path);
  });
  test("removePhoto sets photo to null and deletes the file after the update", async () => {
    removePhoto(ctx, "i1", old);
    expect(m.updateDoc.mock.calls[0]![1]).toEqual({ photo: null, updatedAt: "SERVER_TIME", updatedBy: "u1" });
    await vi.waitFor(() => expect(m.del).toHaveBeenCalledTimes(1));
  });
  test("a rejected removal keeps the file and reports the error", async () => {
    m.updateDoc.mockRejectedValue(new Error("denied"));
    removeDocument(ctx, "i1", old);
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    expect(m.del).not.toHaveBeenCalled();
  });
  test("a failed file deletion after a removal is silent (the purge collects it)", async () => {
    m.del.mockRejectedValue(new Error("gone"));
    removeDocument(ctx, "i1", old);
    await vi.waitFor(() => expect(m.del).toHaveBeenCalled());
    await settled();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("upload failures", () => {
  test("a refusal in savings mode says that uploads are paused", async () => {
    for (const [savings, code] of [[true, "paused"], [false, "denied"]] as const) {
      m.upload.mockImplementation(() => failTask("storage/unauthorized"));
      m.getDoc.mockResolvedValue({ get: () => savings });
      await expect(setPhoto(ctx, "i1", null, prepared, () => {})).rejects.toMatchObject({ code });
    }
    m.getDoc.mockRejectedValue(new Error("offline"));
    await expect(setPhoto(ctx, "i1", null, prepared, () => {})).rejects.toMatchObject({ code: "denied" });
  });
  test.each([["storage/unauthorized", "denied"], ["storage/retry-limit-exceeded", "network"], ["storage/unknown", "unknown"]])(
    "%s rejects with '%s' and the item is not written", async (storageCode, want) => {
      m.upload.mockReturnValue(failTask(storageCode));
      await expect(setPhoto(ctx, "i1", null, prepared, () => {})).rejects.toMatchObject({ code: want });
      expect(m.updateDoc).not.toHaveBeenCalled();
    });
  test("going offline during an upload cancels it and rejects with 'network' at once", async () => {
    const t = hangTask();
    m.upload.mockReturnValue(t);
    const p = setPhoto(ctx, "i1", null, prepared, () => {});
    await settled();
    window.dispatchEvent(new Event("offline"));
    await expect(p).rejects.toBeInstanceOf(FileError);
    await expect(p).rejects.toMatchObject({ code: "network" });
    expect(t.cancel).toHaveBeenCalled();
    expect(m.updateDoc).not.toHaveBeenCalled();
  });
  test("starting offline rejects with 'network' and uploads nothing", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await expect(addDocument(ctx, "i1", prepared, () => {})).rejects.toMatchObject({ code: "network" });
    expect(m.upload).not.toHaveBeenCalled();
  });
});

describe("readFile", () => {
  test("returns a blob typed as the FileRef says, even if the server says otherwise", async () => {
    m.getBlob.mockResolvedValue(new Blob(["x"], { type: "text/html" }));
    const out = await readFile(old);
    expect(m.getBlob.mock.calls[0]![0].fullPath).toBe(old.path);
    expect(out.type).toBe("image/jpeg");
    expect(out.size).toBe(1);
  });
});

describe("stalled connections (still online, no offline event)", () => {
  afterEach(() => vi.useRealTimers());
  test("an upload with no progress for UPLOAD_STALL_MS is cancelled and rejects with 'network'", async () => {
    vi.useFakeTimers();
    const t = hangTask();
    m.upload.mockReturnValue(t);
    const p = expect(setPhoto(ctx, "i1", null, prepared, () => {})).rejects.toMatchObject({ code: "network" });
    await vi.advanceTimersByTimeAsync(UPLOAD_STALL_MS);
    await p;
    expect(t.cancel).toHaveBeenCalled();
    expect(m.updateDoc).not.toHaveBeenCalled();
  });
  test("progress keeps a slow upload alive, even when the whole upload takes longer than the stall limit", async () => {
    vi.useFakeTimers();
    let cb!: { next: Cb; done: () => void };
    const t = { cancel: vi.fn(), on(_e: string, next: Cb, _err: unknown, done: () => void) { cb = { next, done }; } };
    m.upload.mockReturnValue(t);
    const p = setPhoto(ctx, "i1", null, prepared, () => {});
    for (const bytes of [100, 200, 300]) {
      await vi.advanceTimersByTimeAsync(UPLOAD_STALL_MS - 1000);
      cb.next({ bytesTransferred: bytes, totalBytes: 400 });
    }
    cb.next({ bytesTransferred: 400, totalBytes: 400 }); cb.done();
    await expect(p).resolves.toBeUndefined();
    expect(t.cancel).not.toHaveBeenCalled();
  });
  test("a download with no answer for READ_TIMEOUT_MS rejects with 'network' instead of loading forever", async () => {
    vi.useFakeTimers();
    m.getBlob.mockReturnValue(new Promise(() => {}));
    const p = expect(readFile(old)).rejects.toMatchObject({ code: "network" });
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    await p;
  });
});

describe("onRejected: the caller shows a refusal in place instead of the global alert", () => {
  const denied = () => Object.assign(new Error("denied"), { code: "permission-denied" });
  test("a refused document add reports 'notAdded', deletes the file and does not use ctx.onError", async () => {
    m.updateDoc.mockRejectedValue(denied());
    const onRejected = vi.fn();
    await addDocument(ctx, "i1", prepared, () => {}, onRejected);
    await vi.waitFor(() => expect(onRejected).toHaveBeenCalledWith(expect.objectContaining({ code: "notAdded" })));
    expect(m.del).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });
  test("a refused photo update reports 'denied' there; any other failure reports 'unknown'", async () => {
    const onRejected = vi.fn();
    m.updateDoc.mockRejectedValueOnce(denied());
    await setPhoto(ctx, "i1", null, prepared, () => {}, onRejected);
    await vi.waitFor(() => expect(onRejected).toHaveBeenLastCalledWith(expect.objectContaining({ code: "denied" })));
    m.updateDoc.mockRejectedValueOnce(new Error("boom"));
    await setPhoto(ctx, "i1", null, prepared, () => {}, onRejected);
    await vi.waitFor(() => expect(onRejected).toHaveBeenLastCalledWith(expect.objectContaining({ code: "unknown" })));
  });
});
