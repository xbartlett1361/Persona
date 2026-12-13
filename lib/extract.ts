// Turn uploaded files into plain text, on the server. Supported: PDF, DOCX,
// TXT, MD, .eml (one email) and .mbox (a mailbox export: many emails).
import { unzipSync, strFromU8 } from "fflate";
import PostalMime from "postal-mime";

export type Doc = { name: string; kind: "document" | "email"; text: string };

export { ACCEPT } from "./extract-shared";
const MAX_EMAILS_PER_MBOX = 200;

export async function extractFile(name: string, data: Uint8Array): Promise<Doc[]> {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  switch (ext) {
    case "pdf": return [{ name, kind: "document", text: await pdfText(data) }];
    case "docx": return [{ name, kind: "document", text: docxText(data) }];
    case "txt": case "md": case "markdown": return [{ name, kind: "document", text: strFromU8(data) }];
    case "eml": return [await emailDoc(name, data)];
    case "mbox": return mboxDocs(name, data);
    default: throw new Error(`"${name}" isn't a supported file type. Use PDF, DOCX, TXT, MD, EML or MBOX.`);
  }
}

async function pdfText(data: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

// A .docx is a zip; the text lives in word/document.xml.
export function docxText(data: Uint8Array): string {
  const files = unzipSync(data, { filter: (f) => f.name === "word/document.xml" });
  const xml = files["word/document.xml"];
  if (!xml) throw new Error("this .docx has no document text (is it a real Word file?)");
  return strFromU8(xml)
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function emailDoc(name: string, raw: Uint8Array | string): Promise<Doc> {
  const e = await PostalMime.parse(raw);
  const who = (a?: { name?: string; address?: string }) => (a ? [a.name, a.address && `<${a.address}>`].filter(Boolean).join(" ") : "");
  const to = (e.to ?? []).map((a) => who(a as { name?: string; address?: string })).join(", ");
  const body = e.text?.trim() || (e.html ?? "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return {
    name: e.subject ? `${name}: ${e.subject}` : name,
    kind: "email",
    text: [`From: ${who(e.from as { name?: string; address?: string })}`, `To: ${to}`, `Date: ${e.date ?? ""}`, `Subject: ${e.subject ?? ""}`, "", body].join("\n"),
  };
}

// mbox: messages are separated by lines starting with "From ".
async function mboxDocs(name: string, data: Uint8Array): Promise<Doc[]> {
  const parts = strFromU8(data).split(/^From .*\r?\n/m).filter((p) => p.trim());
  const out: Doc[] = [];
  for (const [i, p] of parts.slice(0, MAX_EMAILS_PER_MBOX).entries()) {
    out.push(await emailDoc(`${name} #${i + 1}`, p.replace(/^>From /gm, "From ")));
  }
  return out;
}

// What goes to the model. Opus has a very large context, so the cap is high;
// anything over it is listed (never silently dropped) so the user knows.
export const MAX_TOTAL_CHARS = 600_000;
export function packDocs(docs: Doc[]): { text: string; included: Doc[]; skipped: Doc[] } {
  const included: Doc[] = [], skipped: Doc[] = [];
  let total = 0;
  for (const d of docs) {
    if (!d.text.trim()) { skipped.push(d); continue; }
    if (total + d.text.length > MAX_TOTAL_CHARS) { skipped.push(d); continue; }
    total += d.text.length;
    included.push(d);
  }
  const text = included.map((d, i) => `<${d.kind} index="${i + 1}" name="${d.name.replace(/"/g, "'")}">\n${d.text.trim()}\n</${d.kind}>`).join("\n\n");
  return { text, included, skipped };
}
