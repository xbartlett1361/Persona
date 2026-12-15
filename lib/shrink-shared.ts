// The one image-shrinking rule, shared by the server, the vault and the extension.
export const LONG_EDGE = 2000;
export const QUALITY = 80; // JPEG quality (0.8 in the browser)
export const SHRINK_OVER = 600_000; // smaller images are stored as they are
export const jpgName = (filename: string) => (/\.[a-z0-9]{1,5}$/i.test(filename) ? filename.replace(/\.[a-z0-9]{1,5}$/i, ".jpg") : `${filename}.jpg`);
