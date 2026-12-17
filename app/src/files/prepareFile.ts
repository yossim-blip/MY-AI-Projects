/**
 * Checks a picked file and shrinks images on the device before upload. The decision rests on the file's own
 * bytes, never on its name or the type the browser reports.
 */
import { FILE_LIMITS, PHOTO_TYPES, cleanFileName, detectFileType, fitWithin, type FileType } from "@shelvx/shared";

export type FileErrorCode = "empty" | "unsupported" | "tooLarge" | "unreadable" | "network" | "denied" | "paused" | "notAdded" | "unknown";
/** A file problem the user can understand; `code` selects the translated message (`files.error.<code>`). */
export class FileError extends Error {
  constructor(readonly code: FileErrorCode) { super(code); this.name = "FileError"; }
}
export type FileUse = "photo" | "document";
export interface PreparedFile { blob: Blob; contentType: FileType; originalName: string }
/** Decodes an image and returns it as a JPEG whose longest side is at most `maxSide` pixels. */
export type Reencode = (file: Blob, maxSide: number, quality: number) => Promise<Blob>;

// Photos stay small; documents keep more detail so printed receipts remain readable.
const SETTINGS = { photo: { maxSide: 1600, quality: 0.8 }, document: { maxSide: 2400, quality: 0.85 } } as const;

/**
 * The default `Reencode`: draws the picture upright (EXIF rotation applied) on a canvas over white and exports a JPEG.
 * Re-encoding drops all metadata, GPS included.
 */
export const canvasReencode: Reencode = async (file, maxSide, quality) => {
  // `imageOrientation` is not understood everywhere; the plain call applies the rotation in current browsers.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, maxSide);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#fff"; // transparent PNG areas would turn black in a JPEG
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new Error("encode failed");
    return blob;
  } finally {
    bitmap.close();
  }
};

/** Validates `file` for `use` and returns what to upload. Throws `FileError` for a file that cannot be used. */
export async function prepareFile(file: File, use: FileUse, reencode: Reencode = canvasReencode): Promise<PreparedFile> {
  if (file.size === 0) throw new FileError("empty");
  const type = detectFileType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  const allowed: readonly string[] = use === "photo" ? PHOTO_TYPES : [...PHOTO_TYPES, "application/pdf"];
  if (!type || !allowed.includes(type)) throw new FileError("unsupported");

  if (type === "application/pdf") {
    if (file.size > FILE_LIMITS.bytes) throw new FileError("tooLarge");
    return { blob: file.slice(0, file.size, type), contentType: type, originalName: cleanFileName(file.name, type) };
  }

  if (file.size > FILE_LIMITS.sourceImageBytes) throw new FileError("tooLarge");
  const { maxSide, quality } = SETTINGS[use];
  let blob: Blob;
  try { blob = await reencode(file, maxSide, quality); } catch { throw new FileError("unreadable"); }
  if (blob.size > FILE_LIMITS.bytes) throw new FileError("tooLarge");
  return { blob, contentType: "image/jpeg", originalName: cleanFileName(file.name, "image/jpeg") };
}
