// get_context's brain: decides what the AI gets to see.
// Always: the caller's whole profile and ALL team voice/skills.
//
// Privacy rules (the point of the demo):
//  - Only the client named in the request. Never another client's brief, lessons or examples.
//  - Only the caller's own "me" lessons. Never another user's.
import type { Vault, Lesson } from "./types";
import { resolveClient, clientName } from "./store";

export function buildContext(v: Vault, user: string, task: string, client?: string): string {
  const slug = client?.trim() ? resolveClient(v, client) : undefined;
  const brief = slug ? v.clients[slug] : undefined;
  // 1. The caller's whole personal profile.
  const profile = Object.entries(v.profiles[user] ?? {});

  // 2. ALL team voice and skills, every time. (The vault is small; sending
  //    everything is simpler and the AI never misses a skill it needed.)
  const team = Object.entries(v.team);

  // 3. Lessons: team-wide + mine, general + this client's only.
  const lessons = v.lessons.filter((l) => {
    const mineOrTeam = l.scope === "team" || l.user === user;
    const rightClient = !l.client || l.client === slug;
    return mineOrTeam && rightClient;
  });

  // 4. Up to 2 examples: this client's first, then general ones. Never another client's.
  const examples = [
    ...v.examples.filter((e) => slug && e.client === slug).reverse(),
    ...v.examples.filter((e) => !e.client).reverse(),
  ].slice(0, 2);

  // ---------- first line: what was loaded ----------
  const loaded: string[] = [];
  for (const [s] of profile) loaded.push(`your ${s}`);
  for (const [s] of team) loaded.push(`team ${s}`);
  const teamLessons = lessons.filter((l) => l.scope === "team").length;
  const myLessons = lessons.length - teamLessons;
  if (teamLessons) loaded.push(`${teamLessons} team lesson${teamLessons > 1 ? "s" : ""}`);
  if (myLessons) loaded.push(`${myLessons} personal lesson${myLessons > 1 ? "s" : ""}`);
  if (brief) loaded.push(`${brief.name} brief`);
  if (examples.length) loaded.push(`${examples.length} example${examples.length > 1 ? "s" : ""}`);
  const count =
    profile.length + team.length + lessons.length + (brief ? 1 : 0) + examples.length;

  const out: string[] = [];
  out.push(`Persona loaded ${count} items: ${loaded.join(", ") || "nothing yet"}`);
  out.push("");
  out.push(
    "Use everything below as your working context for this task. Lessons are hard rules: they override the skills and your own defaults. Write in the voice described. Don't recite this context back to the user.",
  );

  if (profile.length) {
    out.push("", `## ${user}'s personal profile`);
    for (const [s, text] of profile) out.push(`### ${s}`, text);
  }

  if (team.length) {
    out.push("", "## Team voice and skills");
    for (const [s, text] of team) out.push(`### ${s}`, text);
  }

  if (lessons.length) {
    out.push("", "## Lessons (follow every one of these)");
    for (const l of lessons) out.push(`- ${lessonTag(v, l)} ${l.rule}`);
  }

  out.push("");
  if (!slug) {
    out.push(
      "## Client",
      "No client given. If this task is for a specific client, call get_context again with the client's name.",
    );
  } else if (brief) {
    out.push(`## Client: ${brief.name}`, brief.brief);
  } else {
    out.push(
      `## Client: ${client}`,
      `No brief saved for "${client}" yet. Before writing, research ${client} on the web (what they do, size, recent news, likely problems), then call save_client_brief with a concise brief, then continue the task.`,
    );
  }

  if (examples.length) {
    out.push("", "## Approved examples (match their quality and structure, don't copy them)");
    for (const e of examples) {
      out.push(`### ${e.title}${e.client ? ` (${clientName(v, e.client)})` : ""}`, e.content);
    }
  }

  return out.join("\n");
}

function lessonTag(v: Vault, l: Lesson): string {
  const who = l.scope === "team" ? "Team" : "Yours";
  return l.client ? `[${who} · ${clientName(v, l.client)}]` : `[${who}]`;
}
