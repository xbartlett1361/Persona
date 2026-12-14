// A file's "text twin": the readable text the AI gets instead of the file.
// PDF and DOCX: extracted text · MD/TXT: as is · HTML and Claude artifacts:
// the readable text · PPTX: each slide's text · images: none (the user's AI
// looks at them when it processes the Inbox).
import { unzipSync, strFromU8 } from "fflate";
import { docxText } from "./extract";

export const MAX_TWIN = 200_000; // characters kept; longer documents are cut (and say so)
export const EXCERPT = 1_500;

export { kindOf, extOf, type Kind } from "./files-shared";
import { kindOf, extOf } from "./files-shared";

const MIME: Record<string, string> = {
  pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", md: "text/markdown", markdown: "text/markdown",
  txt: "text/plain", csv: "text/csv", json: "application/json", html: "text/html", htm: "text/html",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
};
export function mimeOf(filename: string, given?: string | null): string {
  const g = (given ?? "").split(";")[0].trim().toLowerCase();
  if (g && g !== "application/octet-stream" && g !== "binary/octet-stream") return g;
  return MIME[extOf(filename)] ?? "application/octet-stream";
}

const decode = (s: string) =>
  s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

// The readable text of an HTML page: no scripts, styles, menus or footers.
export function htmlText(html: string): string {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
  const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html)
    .replace(/<(script|style|noscript|svg|nav|footer|header|template|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<h([1-6])\b[^>]*>/gi, (_, n) => `\n\n${"#".repeat(Number(n))} `)
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|table|ul|ol|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decode(body).replace(/[ \t\f\v]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return title && !text.startsWith(title) ? `# ${decode(title)}\n\n${text}` : text;
}

// Each slide's text, in order.
export function pptxText(data: Uint8Array): string {
  const files = unzipSync(data, { filter: (f) => /^ppt\/slides\/slide\d+\.xml$/.test(f.name) });
  return Object.keys(files)
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)![1]) - Number(b.match(/(\d+)\.xml$/)![1]))
    .map((name, i) => {
      const xml = strFromU8(files[name]);
      const paras = xml.split(/<\/a:p>/).map((p) => decode([...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join(""))).filter((t) => t.trim());
      return `## Slide ${i + 1}\n${paras.join("\n")}`;
    })
    .join("\n\n");
}

async function pdfText(data: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const { text } = await extractText(pdf, { mergePages: false });
  return (text as string[]).map((t, i) => `--- page ${i + 1} ---\n${t.trim()}`).join("\n\n");
}

// Never throws: a file that can't be read is still saved, just without text.
export async function textTwin(filename: string, mime: string, data: Uint8Array): Promise<{ text: string; note?: string }> {
  try {
    let text = "";
    switch (kindOf(filename, mime)) {
      case "pdf": text = await pdfText(data); break;
      case "docx": text = docxText(data); break;
      case "pptx": text = pptxText(data); break;
      case "html": text = htmlText(strFromU8(data)); break;
      case "text": text = strFromU8(data); break;
      case "image": return { text: "", note: "images have no text twin; your AI looks at them when it processes the Inbox" };
      default: return { text: "", note: "Persona can't read this file type yet; it's stored as is" };
    }
    text = text.replace(/\r\n/g, "\n").replace(/\u0000/g, "").trim();
    if (!text) return { text: "", note: "no readable text found (a scanned PDF?)" };
    if (text.length > MAX_TWIN) return { text: `${text.slice(0, MAX_TWIN)}\n\n[… cut: the document is ${text.length.toLocaleString()} characters; Persona keeps the first ${MAX_TWIN.toLocaleString()}]`, note: "long document: text cut" };
    return { text };
  } catch (e) {
    return { text: "", note: `couldn't read the text (${e instanceof Error ? e.message : String(e)})` };
  }
}
