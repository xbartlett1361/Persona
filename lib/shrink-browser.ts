// The browser half of image shrinking (the vault's Save sheet): the same rule
// as the server's (lib/shrink.ts) and the extension's: JPEG at 0.8, long edge
// at most 2000 px, only for images over 600 KB. Text stays readable.
import { LONG_EDGE, SHRINK_OVER, jpgName } from "./shrink-shared";

export async function shrinkForUpload(f: File, over = SHRINK_OVER): Promise<File> {
  if (f.size <= over || !/^image\/(png|jpeg|webp|gif|bmp)$/i.test(f.type)) return f;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, LONG_EDGE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.8));
    if (!blob || blob.size >= f.size) return f;
    return new File([blob], jpgName(f.name), { type: "image/jpeg", lastModified: f.lastModified });
  } catch {
    return f; // the server shrinks it instead
  }
}
