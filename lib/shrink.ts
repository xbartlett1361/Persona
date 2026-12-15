// Images are shrunk before they're stored, on every path: the iPhone shortcut
// and the vault and extension shrink on the device; this is the server's last
// resort for anything that still arrives big. JPEG at quality 80, the long
// edge at most 2000 px: an iPhone screenshot becomes ~920 x 2000, and text in
// it stays readable.
import { LONG_EDGE, QUALITY, SHRINK_OVER, jpgName } from "./shrink-shared";
export { LONG_EDGE, QUALITY, SHRINK_OVER, jpgName };

const SHRINKABLE = /^image\/(png|jpeg|jpg|webp|tiff|gif|avif|heic|heif)$/i;

export type Shrunk = { bytes: Uint8Array; mime: string; filename: string; shrunk: boolean };


export async function shrinkImage(bytes: Uint8Array, mime: string, filename: string, over = SHRINK_OVER): Promise<Shrunk> {
  const same = { bytes, mime, filename, shrunk: false };
  if (bytes.byteLength <= over || !SHRINKABLE.test(mime)) return same;
  try {
    const sharp = (await import("sharp")).default;
    const out = await sharp(Buffer.from(bytes), { failOn: "none" })
      .rotate() // keep the phone's orientation
      .resize({ width: LONG_EDGE, height: LONG_EDGE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: QUALITY, mozjpeg: true })
      .toBuffer();
    if (out.byteLength >= bytes.byteLength) return same;
    return { bytes: new Uint8Array(out), mime: "image/jpeg", filename: jpgName(filename), shrunk: true };
  } catch {
    return same; // not an image sharp can read (e.g. HEIC): store it as it came
  }
}
