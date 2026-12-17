// The weekly Monday report email to each workspace owner (Vercel cron, Mondays).
// Off unless POSTMARK_SERVER_TOKEN and REPORT_FROM are set: Persona sends nothing by default.
// Once per week per workspace (config.reportSent), so a repeated cron call sends nothing twice.
import { listWorkspaces } from "./workspaces";
import { inWorkspace } from "./scope";
import { loadWorkspace, setConfig } from "./repo";
import { mondayReport, reportEmail } from "./report";
import { weekOf } from "./brain";

export type SendResult = { workspace: string; to?: string; sent: boolean; why?: string };

export async function sendReports(at = Date.now(), fetchImpl: typeof fetch = fetch): Promise<SendResult[]> {
  const token = process.env.POSTMARK_SERVER_TOKEN, from = process.env.REPORT_FROM;
  if (!token || !from) return [{ workspace: "*", sent: false, why: "email not set up (POSTMARK_SERVER_TOKEN, REPORT_FROM)" }];
  const week = weekOf(new Date(at).toISOString());
  const out: SendResult[] = [];
  for (const meta of (await listWorkspaces()).filter((w) => w.kind === "mine" || !!w.guest)) {
    out.push(await inWorkspace(meta.id, async () => {
      const ws = await loadWorkspace();
      const to = ws.members.find((m) => m.id === meta.owner && m.status === "active")?.email;
      if (!to) return { workspace: meta.id, sent: false, why: "the owner has no email (Team → People)" };
      if (ws.config.reportSent === week) return { workspace: meta.id, to, sent: false, why: "already sent this week" };
      const mail = reportEmail(mondayReport(ws, at), meta.name);
      const res = await fetchImpl("https://api.postmarkapp.com/email", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", "X-Postmark-Server-Token": token },
        body: JSON.stringify({ From: from, To: to, Subject: mail.subject, TextBody: mail.text, HtmlBody: mail.html, MessageStream: "outbound" }),
      });
      if (!res.ok) return { workspace: meta.id, to, sent: false, why: `Postmark answered ${res.status}` };
      await setConfig({ reportSent: week });
      return { workspace: meta.id, to, sent: true };
    }));
  }
  return out;
}
