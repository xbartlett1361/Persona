// Copies pdf.js (the browser build) into public/pdfjs so the vault can draw
// page-1 thumbnails of PDFs. Runs before build, dev and test. Generated: not in git.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public/pdfjs");
mkdirSync(out, { recursive: true });
for (const f of ["pdf.min.mjs", "pdf.worker.min.mjs"]) copyFileSync(join(root, "node_modules/pdfjs-dist/build", f), join(out, f));
console.log("pdf.js copied to public/pdfjs");
