// Lessons from outside chat. An email (or later a Slack message) becomes one or
// more PENDING lessons. Pending lessons never reach the AI until someone
// approves them in the vault as "me", "team" or one account.
import type { Workspace, Item } from "./types";
import { newId, now } from "./util";

export type InboundAttachment = { name: string; mime: string; base64: string };
export type InboundEmail = { from: string; subject: string; text: string; attachments?: InboundAttachment[] };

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
  return {
    from: email,
    subject: str("Subject", "subject"),
    text: str("StrippedTextReply", "TextBody", "text", "plain", "body") || str("HtmlBody", "html").replace(/<[^>]+>/g, " "),
    ...(attachments.length ? { attachments } : {}),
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
