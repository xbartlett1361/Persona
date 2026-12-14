// The database side of learning: match what was sent to its run, keep the
// differences on the run, and save the candidate lessons they suggest.
import { loadWorkspace, putItem, putRun } from "./repo";
import { matchSentToRun, diffDraft, sentCandidates, feedbackCandidate, accountFor, type SentEmail } from "./learn";
import { now } from "./util";
import type { Item } from "./types";

export type SentResult = { matched: boolean; run?: string; how?: "tag" | "match"; changes: string[]; candidates: number; message: string };

export async function learnFromSent(e: SentEmail, via: "bcc" | "extension"): Promise<SentResult> {
  const ws = await loadWorkspace();
  const m = matchSentToRun(ws, e);
  if (!m || !m.run.output) {
    return { matched: false, changes: [], candidates: 0, message: "No matching draft from the last 30 days. Nothing kept." };
  }
  const changes = diffDraft(m.run.output, e.text);
  await putRun({ ...m.run, sent: { at: now(), via, subject: e.subject?.slice(0, 200), changes } });
  const items = sentCandidates(ws, m.run, changes, via);
  await Promise.all(items.map(putItem));
  const n = changes.length;
  return {
    matched: true, run: m.run.id, how: m.how, changes: changes.map((c) => c.summary), candidates: items.length,
    message: n ? `Learned ${n} change${n === 1 ? "" : "s"}: ${changes.map((c) => c.summary).join(", ")}.` : "Sent as drafted. Nothing to learn.",
  };
}

export async function saveFeedback(f: { text: string; user: string; via: string; emails?: string[]; account?: string }): Promise<Item | undefined> {
  const ws = await loadWorkspace();
  const account = f.account ?? accountFor(ws, f.text, f.emails);
  const it = feedbackCandidate(ws, { text: f.text, user: f.user, account, via: f.via });
  if (it) await putItem(it);
  return it;
}
