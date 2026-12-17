import { describe, expect, test } from "vitest";
import { FILE_LIMITS, cleanFileName, detectFileType, fitWithin, itemFilePath } from "./files";

const bytes = (...b: number[]) => Uint8Array.from(b);
const ascii = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
const pad = (b: Uint8Array, n = 16) => Uint8Array.from({ length: Math.max(n, b.length) }, (_, i) => b[i] ?? 0);

describe("detectFileType", () => {
  test.each([
    ["JPEG", bytes(0xff, 0xd8, 0xff, 0xe0), "image/jpeg"],
    ["PNG", bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), "image/png"],
    ["WebP", Uint8Array.from([...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEBPVP8 ")]), "image/webp"],
    ["PDF", ascii("%PDF-1.7\n"), "application/pdf"],
  ])("%s is recognised by its bytes", (_n, head, type) => expect(detectFileType(pad(head))).toBe(type));

  test.each([
    ["an empty file", new Uint8Array()],
    ["two bytes", bytes(0xff, 0xd8)],
    ["an HTML page", ascii("<!doctype html><html>")],
    ["HEIC", Uint8Array.from([0, 0, 0, 0x18, ...ascii("ftypheic")])],
    ["a WAV file", Uint8Array.from([...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WAVEfmt ")])],
    ["a GIF", ascii("GIF89a")],
    ["an SVG", ascii("<svg xmlns=")],
  ])("%s is refused", (_n, head) => expect(detectFileType(head)).toBeNull());
});

describe("cleanFileName", () => {
  test.each([
    ["receipt.PNG", "image/jpeg", "receipt.jpg"],
    ["קבלה מקרר.pdf", "application/pdf", "קבלה מקרר.pdf"],
    ["C:\\x\\a/b.pdf", "application/pdf", "b.pdf"],
    ["in\u202Efdp.exe\n.pdf", "application/pdf", "infdp.exe.pdf"],
    ["", "image/jpeg", "file.jpg"],
    ["   ", "image/png", "file.png"],
    ["photo", "image/webp", "photo.webp"],
    ["my.file", "image/jpeg", "my.file.jpg"],
  ] as const)("%j as %s becomes %j", (name, type, want) => expect(cleanFileName(name, type)).toBe(want));

  test("a very long name is cut to 200 characters and keeps its extension", () => {
    const out = cleanFileName("x".repeat(300) + ".pdf", "application/pdf");
    expect(out).toHaveLength(FILE_LIMITS.originalName);
    expect(out.endsWith(".pdf")).toBe(true);
  });
  test("cutting never splits an emoji", () => {
    const out = cleanFileName("😀".repeat(150) + ".pdf", "application/pdf");
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out).not.toMatch(/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/);
    expect(out.endsWith(".pdf")).toBe(true);
  });
});

test("itemFilePath", () => expect(itemFilePath("h1", "i1", "f1")).toBe("households/h1/items/i1/f1"));

describe("fitWithin", () => {
  test.each([
    [4000, 3000, 1600, { width: 1600, height: 1200 }],
    [3000, 4000, 1600, { width: 1200, height: 1600 }],
    [800, 600, 1600, { width: 800, height: 600 }],
    [1600, 1600, 1600, { width: 1600, height: 1600 }],
    [10000, 2, 1600, { width: 1600, height: 1 }],
  ])("%ix%i within %i", (w, h, max, want) => expect(fitWithin(w, h, max)).toEqual(want));
});

test("limits match the spec", () => expect(FILE_LIMITS).toEqual({ bytes: 10_485_760, sourceImageBytes: 52_428_800, documents: 5, originalName: 200 }));
