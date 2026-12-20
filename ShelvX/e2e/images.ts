import type { Page } from "@playwright/test";

/** The smallest valid-looking PDF for upload tests (only its first bytes matter to the app). */
export const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

/** A JPEG of the given size drawn by the browser (a coloured gradient, so it is not trivially small). */
export async function jpegBuffer(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(({ w, h }) => {
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#d33"); g.addColorStop(1, "#36c");
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.9).split(",")[1]!;
  }, { w: width, h: height });
  return Buffer.from(base64, "base64");
}

/**
 * Inserts an EXIF block (orientation and a GPS entry) right after the JPEG start marker, like a phone camera does.
 * Layout, big-endian: TIFF header, IFD0 with Orientation and a pointer to the GPS IFD, then the GPS IFD (latitude ref).
 */
export function withExif(jpeg: Buffer, orientation: number): Buffer {
  const tiff = Buffer.alloc(56);
  tiff.write("MM", 0); tiff.writeUInt16BE(0x002a, 2); tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(2, 8);                                                                    // IFD0: two entries
  tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(orientation, 18);
  tiff.writeUInt16BE(0x8825, 22); tiff.writeUInt16BE(4, 24); tiff.writeUInt32BE(1, 26); tiff.writeUInt32BE(38, 30); // GPS IFD at 38
  tiff.writeUInt32BE(0, 34);                                                                   // no next IFD
  tiff.writeUInt16BE(1, 38);                                                                   // GPS IFD: one entry
  tiff.writeUInt16BE(0x0001, 40); tiff.writeUInt16BE(2, 42); tiff.writeUInt32BE(2, 44); tiff.write("N\0", 48, "latin1");
  tiff.writeUInt32BE(0, 52);
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([0, 2 + 6 + tiff.length]), Buffer.from("Exif\0\0", "latin1"), tiff]);
  return Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
}

/** Pixel size of a JPEG, read from its start-of-frame marker. */
export function jpegSize(jpeg: Buffer): { width: number; height: number } {
  for (let pos = 2; pos + 9 < jpeg.length && jpeg[pos] === 0xff;) {
    const marker = jpeg[pos + 1]!;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: jpeg.readUInt16BE(pos + 5), width: jpeg.readUInt16BE(pos + 7) };
    }
    pos += 2 + jpeg.readUInt16BE(pos + 2);
  }
  throw new Error("not a JPEG with a frame header");
}

/** Whether the bytes contain an EXIF block anywhere (where location data would live). */
export const hasExif = (data: Buffer): boolean => data.includes(Buffer.from("Exif\0\0", "latin1"));
