/** File limits, content detection, names and paths for item photos and documents (shared by app, rules tests and functions). */

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const DOCUMENT_TYPES = [...PHOTO_TYPES, "application/pdf"] as const;
export type FileType = (typeof DOCUMENT_TYPES)[number];

/**
 * Limits. `bytes` and `documents` and `originalName` are mirrored by `firestore.rules` and `storage.rules`.
 * `sourceImageBytes` is only a device-side cap on the picture before it is shrunk.
 */
export const FILE_LIMITS = { bytes: 10_485_760, sourceImageBytes: 52_428_800, documents: 5, originalName: 200 } as const;

const EXTENSION: Record<FileType, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const startsWith = (head: Uint8Array, bytes: readonly number[], at = 0) => bytes.every((b, i) => head[at + i] === b);
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));

/**
 * Identifies a file from its first bytes (16 are enough). The name and the type the browser reports are
 * ignored on purpose: a web page renamed `photo.jpg` is not a JPEG. Returns null for anything else.
 */
export function detectFileType(head: Uint8Array): FileType | null {
  if (startsWith(head, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(head, text("RIFF")) && startsWith(head, text("WEBP"), 8)) return "image/webp";
  if (startsWith(head, text("%PDF-"))) return "application/pdf";
  return null;
}

// Control characters and invisible direction marks, which can disguise a name (for example "fdp.exe" reversed).
const HIDDEN = /[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g;
const KNOWN_EXTENSION = /\.(jpe?g|png|webp|pdf|heic|heif|gif)$/i;

/**
 * A safe display name for a stored file: no folders, no hidden characters, the extension of the real type,
 * and at most 200 characters (a cut never splits a surrogate pair).
 */
export function cleanFileName(name: string, type: FileType): string {
  const ext = `.${EXTENSION[type]}`;
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1).replace(HIDDEN, "").trim();
  let stem = base.replace(KNOWN_EXTENSION, "").trim() || "file";
  const room = FILE_LIMITS.originalName - ext.length;
  while (stem.length > room) stem = stem.slice(0, -1);
  if (/[\uD800-\uDBFF]$/.test(stem)) stem = stem.slice(0, -1); // a cut left half of a pair
  return stem + ext;
}

/** Storage path of a file: `households/{householdId}/items/{itemId}/{fileId}`. */
export function itemFilePath(householdId: string, itemId: string, fileId: string): string {
  return `households/${householdId}/items/${itemId}/${fileId}`;
}

/** Size that fits the longest side into `max` pixels, keeping proportions. Never enlarges; each side is at least 1. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
