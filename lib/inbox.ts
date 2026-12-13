// Lessons from outside chat. An email (or later a Slack message) becomes one or
// more PENDING lessons. Pending lessons never reach the AI until someone
// approves them in the vault as "me", "team" or one account.
import type { Workspace, Item } from "./types";
import { newId, now } from "./util";

export type InboundEmail = { from: string; subject: string; text: string };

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
  return {
    from: email,
    subject: str("Subject", "subject"),
    text: str("StrippedTextReply", "TextBody", "text", "plain", "body") || str("HtmlBody", "html").replace(/<[^>]+>/g, " "),
  };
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
