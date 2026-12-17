import { describe, expect, test, vi } from "vitest";
import { FILE_LIMITS } from "@shelvx/shared";
import { FileError, prepareFile, type Reencode } from "./prepareFile";

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PDF = [...Buffer.from("%PDF-1.7\n")];
const file = (head: number[], size: number, name: string, type: string) => {
  const body = new Uint8Array(Math.max(size, head.length));
  body.set(head);
  return new File([size === 0 ? new Uint8Array() : body.subarray(0, size)], name, { type });
};
const output = (size = 1000) => new Blob([new Uint8Array(size)], { type: "image/jpeg" });
const fakeReencode = (size = 1000) => vi.fn<Reencode>(async () => output(size));
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => (e instanceof FileError ? e.code : `not a FileError: ${e}`));

describe("images", () => {
  test("a JPEG photo is re-encoded at 1600 / 0.8 and named .jpg", async () => {
    const re = fakeReencode();
    const f = file(JPEG, 5000, "IMG_0001.JPEG", "image/jpeg");
    const out = await prepareFile(f, "photo", re);
    expect(re).toHaveBeenCalledWith(f, 1600, 0.8);
    expect(out).toMatchObject({ contentType: "image/jpeg", originalName: "IMG_0001.jpg" });
    expect(out.blob.size).toBe(1000);
  });
  test("a PNG document is re-encoded at 2400 / 0.85 and becomes a JPEG", async () => {
    const re = fakeReencode();
    const f = file(PNG, 5000, "scan.png", "image/png");
    const out = await prepareFile(f, "document", re);
    expect(re).toHaveBeenCalledWith(f, 2400, 0.85);
    expect(out).toMatchObject({ contentType: "image/jpeg", originalName: "scan.jpg" });
  });
  test("a 12 MB image is accepted because it is shrunk", async () => {
    const out = await prepareFile(file(JPEG, 12 * 1024 * 1024, "big.jpg", "image/jpeg"), "photo", fakeReencode());
    expect(out.blob.size).toBe(1000);
  });
  test("an image over 50 MB is 'tooLarge' and is not decoded", async () => {
    const re = fakeReencode();
    expect(await code(prepareFile(file(JPEG, FILE_LIMITS.sourceImageBytes + 1, "huge.jpg", "image/jpeg"), "photo", re))).toBe("tooLarge");
    expect(re).not.toHaveBeenCalled();
  });
  test("a re-encoded result over 10 MB is 'tooLarge'", async () => {
    expect(await code(prepareFile(file(JPEG, 5000, "a.jpg", "image/jpeg"), "photo", fakeReencode(FILE_LIMITS.bytes + 1)))).toBe("tooLarge");
  });
  test("a damaged image (re-encoding fails) is 'unreadable'", async () => {
    const re = vi.fn<Reencode>().mockRejectedValue(new Error("decode"));
    expect(await code(prepareFile(file(JPEG, 5000, "a.jpg", "image/jpeg"), "photo", re))).toBe("unreadable");
  });
});

describe("PDF", () => {
  test("a PDF document passes through byte for byte, without re-encoding", async () => {
    const re = fakeReencode();
    const f = file(PDF, 3000, "warranty.pdf", "application/pdf");
    const out = await prepareFile(f, "document", re);
    expect(re).not.toHaveBeenCalled();
    expect(out).toMatchObject({ contentType: "application/pdf", originalName: "warranty.pdf" });
    expect(new Uint8Array(await out.blob.arrayBuffer())).toEqual(new Uint8Array(await f.arrayBuffer()));
  });
  test("as a photo it is 'unsupported'", async () => {
    expect(await code(prepareFile(file(PDF, 3000, "a.pdf", "application/pdf"), "photo", fakeReencode()))).toBe("unsupported");
  });
  test("exactly 10 MB is accepted and one byte more is 'tooLarge'", async () => {
    const ok = file(PDF, FILE_LIMITS.bytes, "a.pdf", "application/pdf");
    expect((await prepareFile(ok, "document", fakeReencode())).blob.size).toBe(FILE_LIMITS.bytes);
    expect(await code(prepareFile(file(PDF, FILE_LIMITS.bytes + 1, "b.pdf", "application/pdf"), "document", fakeReencode()))).toBe("tooLarge");
  });
});

describe("refused files", () => {
  test("an HTML file named photo.jpg with type image/jpeg is 'unsupported' and nothing is decoded", async () => {
    const re = fakeReencode();
    const html = file([...Buffer.from("<!doctype html>")], 200, "photo.jpg", "image/jpeg");
    expect(await code(prepareFile(html, "photo", re))).toBe("unsupported");
    expect(re).not.toHaveBeenCalled();
  });
  test("HEIC is 'unsupported'", async () => {
    expect(await code(prepareFile(file([0, 0, 0, 0x18, ...Buffer.from("ftypheic")], 300, "IMG.HEIC", "image/heic"), "photo", fakeReencode()))).toBe("unsupported");
  });
  test("a 0-byte file is 'empty'", async () => {
    expect(await code(prepareFile(file([], 0, "a.jpg", "image/jpeg"), "photo", fakeReencode()))).toBe("empty");
  });
  test("a tiny truncated file is 'unsupported'", async () => {
    expect(await code(prepareFile(file([0xff], 1, "a.jpg", "image/jpeg"), "photo", fakeReencode()))).toBe("unsupported");
  });
});
