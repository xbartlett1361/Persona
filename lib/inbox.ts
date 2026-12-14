// Lessons from outside chat. An email (or later a Slack message) becomes one or
// more PENDING lessons. Pending lessons never reach the AI until someone
// approves them in the vault as "me", "team" or one account.
import type { Workspace, Item } from "./types";
import { newId, now } from "./util";

export type InboundAttachment = { name: string; mime: string; base64: string };
export type InboundEmail = {
  from: string; subject: string; text: string; attachments?: InboundAttachment[];
  to?: string[]; cc?: string[]; html?: string;
  recipient?: string; // the address it arrived at (Postmark OriginalRecipient)
  bcc?: boolean; // that address wasn't in To or Cc: the sender bcc'd Persona on a sent email
  forwarded?: boolean; // a forwarded message (client feedback)
};
const EMAIL = /[\w.+-]+@[\w.-]+\.\w+/g;
const emailsIn = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.flatMap((x) => emailsIn(x && typeof x === "object" && "Email" in x ? (x as { Email: string }).Email : x));
  return typeof v === "string" ? (v.match(EMAIL) ?? []).map((e) => e.toLowerCase()) : [];
};

// Postmark inbound (recommended), Resend-style {data: {...}}, or plain {from, subject, text}.
export function normalizeInbound(body: Record<string, unknown>): InboundEmail {
  const b = (body.data && typeof body.data === "object" ? body.data : body) as Record<string, unknown>;
  const str = (...keys: string[]) => {
    for (const k of keys) {
      const v = b[k];
      if (typeof v === "string" && v.trim()) return v;
      if (v && typeof v === "object" && "Email" in v) return String((v as { Email: string }).Email);
    }
    return "";
  };
  const fromRaw = str("FromFull", "From", "from", "sender");
  const email = (fromRaw.match(/[\w.+-]+@[\w.-]+\.\w+/) ?? [""])[0].toLowerCase();
  // Postmark: Attachments [{Name, Content (base64), ContentType}]; others: attachments [{filename, content, content_type}].
  const raw = Array.isArray(b.Attachments) ? b.Attachments : Array.isArray(b.attachments) ? b.attachments : [];
  const attachments: InboundAttachment[] = [];
  for (const a of raw as Record<string, unknown>[]) {
    const name = String(a?.Name ?? a?.filename ?? a?.name ?? "").trim();
    const base64 = String(a?.Content ?? a?.content ?? "").replace(/\s+/g, "");
    if (!name || !base64) continue;
    // Skip inline images like signature logos (Postmark marks them with a ContentID).
    if (a?.ContentID && /^image\//i.test(String(a?.ContentType ?? ""))) continue;
    attachments.push({ name, base64, mime: String(a?.ContentType ?? a?.content_type ?? a?.contentType ?? "") });
  }
  const to = [...new Set([...emailsIn(b.ToFull), ...emailsIn(b.To), ...emailsIn(b.to)])];
  const cc = [...new Set([...emailsIn(b.CcFull), ...emailsIn(b.Cc), ...emailsIn(b.cc)])];
  const recipient = emailsIn(b.OriginalRecipient ?? b.recipient)[0];
  const html = str("HtmlBody", "html");
  // The full text body: a sent email must be compared whole (StrippedTextReply drops quoted parts only).
  const text = str("TextBody", "text", "plain", "body", "StrippedTextReply") || html.replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]+>/g, " ");
  const subject = str("Subject", "subject");
  return {
    from: email,
    subject,
    text,
    ...(attachments.length ? { attachments } : {}),
    ...(to.length ? { to } : {}),
    ...(cc.length ? { cc } : {}),
    ...(html ? { html } : {}),
    ...(recipient ? { recipient, bcc: !to.includes(recipient) && !cc.includes(recipient) } : {}),
    ...(/^\s*(fwd?|fw)\s*:/i.test(subject) || /-{5,}\s*Forwarded message\s*-{5,}|Begin forwarded message:/i.test(text) ? { forwarded: true } : {}),
  };
}

// An email with attachments saves each one as a file. The email's text is the
// note; a line "to: Sparcle" (in the text or as the subject) says where they go.
export function emailFileNote(e: InboundEmail): { note?: string; to?: string } {
  const body = e.text.split(/\r?\n-- ?\r?\n|\r?\nSent from |\r?\nOn .{5,120} wrote:/)[0].replace(/\r/g, "");
  const toLine = body.match(/^\s*to\s*:\s*(.+?)\s*$/im)?.[1] ?? e.subject.match(/^\s*to\s*:\s*(.+?)\s*$/i)?.[1];
  const note = body.split("\n").filter((l) => !/^\s*to\s*:/i.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const subject = e.subject.replace(/^(fwd?|re):\s*/i, "").trim();
  const fallback = subject && !/^\s*to\s*:/i.test(subject) && !GENERIC_SUBJECT.test(subject) ? subject : "";
  return { note: (note || fallback).slice(0, 2000) || undefined, to: toLine };
}

const GENERIC_SUBJECT = /^(fwd?|re|lesson|lessons|note|notes|persona)?:?\s*$/i;

// One lesson per bullet; with no bullets, the subject, else the first paragraph.
export function lessonsFromEmail(e: InboundEmail): string[] {
  const body = e.text
    .split(/\r?\n-- ?\r?\n|\r?\nSent from |\r?\nOn .{5,120} wrote:/)[0]
    .replace(/\r/g, "");
  const bullets = body.split("\n").map((l) => l.trim()).filter((l) => /^([-*•]|\d+[.)])\s+\S/.test(l)).map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, "").trim());
  if (bullets.length) return bullets.slice(0, 20);
  const subject = e.subject.replace(/^(fwd?|re):\s*/i, "").trim();
  if (subject && !GENERIC_SUBJECT.test(subject)) return [subject];
  const first = body.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).find(Boolean);
  return first ? [first.slice(0, 300)] : [];
}

export function inboxItems(ws: Workspace, e: InboundEmail, source: "email-in" | "slack" = "email-in"): Item[] {
  const member = ws.members.find((m) => m.email && m.email.toLowerCase() === e.from);
  const at = now();
  return lessonsFromEmail(e).map((rule) => ({
    id: newId("l-"), type: "lesson", scope: "team", owner: member?.id ?? "inbox", title: rule,
    body: `From ${e.from || "unknown sender"}${e.subject ? `, subject "${e.subject}"` : ""}.`,
    source, status: "pending", createdAt: at, updatedAt: at,
  }));
}
