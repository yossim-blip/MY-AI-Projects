/**
 * Item files: upload, remove and read. Uploads are awaited (they need a network); the item update that follows
 * is started and not awaited, like every write (see `inventoryApi.ts`). A file is always uploaded under a new
 * random id and never overwritten, so a cached copy can never be stale. `getDownloadURL` is never used: its link
 * keeps working for anyone who has it, even after a member leaves the household.
 */
import { arrayRemove, arrayUnion, doc, getDoc, serverTimestamp, updateDoc } from "firebase/firestore";
import { deleteObject, getBlob, ref as storageRef, uploadBytesResumable } from "firebase/storage";
import { itemFilePath, type FileRef } from "@shelvx/shared";
import { errorCode } from "../auth/authErrors";
import { db, storage } from "../firebase";
import type { WriteContext } from "../inventory/inventoryApi";
import { FileError, type FileErrorCode, type PreparedFile } from "./prepareFile";

/** An upload with no progress for this long is cancelled: the phone may think it is online while packets are lost. */
export const UPLOAD_STALL_MS = 30_000;
/** A download with no answer for this long stops loading (the SDK cannot abort it; the late result is ignored). */
export const READ_TIMEOUT_MS = 60_000;

const toError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));
const itemDoc = (ctx: WriteContext, itemId: string) => doc(db, `households/${ctx.householdId}/items/${itemId}`);
/** Removes a stored file; a failure is silent because the purge of the item deletes leftovers. */
const deleteQuietly = (path: string) => { deleteObject(storageRef(storage, path)).catch(() => {}); };

function fileErrorCode(e: unknown): FileErrorCode {
  switch (errorCode(e)) {
    case "storage/unauthorized": case "storage/unauthenticated": return "denied";
    case "storage/retry-limit-exceeded": case "storage/canceled": return "network";
    default: return "unknown";
  }
}

/** A refusal may come from savings mode: asked only then, so that normal use costs no extra read. */
async function refusal(e: unknown): Promise<FileError> {
  const code = fileErrorCode(e);
  if (code !== "denied") return new FileError(code);
  try { return new FileError((await getDoc(doc(db, "config/app"))).get("savings") === true ? "paused" : "denied"); }
  catch { return new FileError("denied"); }
}

/** Uploads a prepared file under a new id. Rejects with a `FileError`; going offline cancels the upload at once. */
function upload(ctx: WriteContext, itemId: string, file: PreparedFile, onProgress: (fraction: number) => void): Promise<FileRef> {
  if (!navigator.onLine) return Promise.reject(new FileError("network"));
  const path = itemFilePath(ctx.householdId, itemId, crypto.randomUUID());
  const task = uploadBytesResumable(storageRef(storage, path), file.blob, { contentType: file.contentType, cacheControl: "private, no-store" });
  return new Promise((resolve, reject) => {
    let stall: ReturnType<typeof setTimeout>;
    const finish = (settle: () => void) => { clearTimeout(stall); window.removeEventListener("offline", onOffline); settle(); };
    const cutOff = () => { task.cancel(); finish(() => reject(new FileError("network"))); };
    const onOffline = cutOff;
    const watch = () => { clearTimeout(stall); stall = setTimeout(cutOff, UPLOAD_STALL_MS); };
    window.addEventListener("offline", onOffline);
    watch();
    task.on("state_changed",
      (s) => { watch(); onProgress(s.bytesTransferred / s.totalBytes); },
      (e) => finish(() => void refusal(e).then(reject)),
      () => finish(() => resolve({ path, contentType: file.contentType, size: file.blob.size, originalName: file.originalName })));
  });
}

/** Where a refusal of an add or replace is reported: the screen that started it (`onRejected`), else the global alert. */
export type OnRejected = (e: FileError) => void;

/**
 * Starts the item update; `accepted` runs when the server took it, `rejected` when it refused it. A refusal goes to
 * `onRejected` as a `FileError` (`deniedCode` for a permission refusal, else "unknown"), or to `ctx.onError` without one.
 */
function commit(ctx: WriteContext, itemId: string, changes: Record<string, unknown>, accepted: () => void, rejected: () => void,
  onRejected?: OnRejected, deniedCode: FileErrorCode = "denied"): void {
  updateDoc(itemDoc(ctx, itemId), { ...changes, updatedAt: serverTimestamp(), updatedBy: ctx.uid })
    .then(accepted, (e) => {
      rejected();
      if (onRejected) onRejected(new FileError(errorCode(e) === "permission-denied" ? deniedCode : "unknown"));
      else ctx.onError(toError(e));
    });
}

/**
 * Uploads a photo and makes it the item's photo. Resolves once the item update has started. The replaced photo
 * (`current`) is deleted only after the server accepted the update; if it refuses, the new file is deleted instead.
 */
export async function setPhoto(ctx: WriteContext, itemId: string, current: FileRef | null, file: PreparedFile, onProgress: (fraction: number) => void, onRejected?: OnRejected): Promise<void> {
  const added = await upload(ctx, itemId, file, onProgress);
  commit(ctx, itemId, { photo: added }, () => { if (current) deleteQuietly(current.path); }, () => deleteQuietly(added.path), onRejected);
}

/** Uploads a document and appends it to the item's documents (the server refuses a sixth one and the file is deleted again). */
export async function addDocument(ctx: WriteContext, itemId: string, file: PreparedFile, onProgress: (fraction: number) => void, onRejected?: OnRejected): Promise<void> {
  const added = await upload(ctx, itemId, file, onProgress);
  commit(ctx, itemId, { documents: arrayUnion(added) }, () => {}, () => deleteQuietly(added.path), onRejected, "notAdded");
}

/** Clears the item's photo, then deletes the file once the server accepted. */
export function removePhoto(ctx: WriteContext, itemId: string, current: FileRef): void {
  commit(ctx, itemId, { photo: null }, () => deleteQuietly(current.path), () => {});
}

/** Removes a document from the item, then deletes its file once the server accepted. */
export function removeDocument(ctx: WriteContext, itemId: string, file: FileRef): void {
  commit(ctx, itemId, { documents: arrayRemove(file) }, () => deleteQuietly(file.path), () => {});
}

/** Downloads a stored file. The blob is typed from the FileRef, never from what the server reports. */
export async function readFile(file: Pick<FileRef, "path" | "contentType">): Promise<Blob> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new FileError("network")), READ_TIMEOUT_MS); });
  try {
    return new Blob([await Promise.race([getBlob(storageRef(storage, file.path)), timeout])], { type: file.contentType });
  } finally { clearTimeout(timer!); }
}
