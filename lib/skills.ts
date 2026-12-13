// Adding a skill: the same rules whether it comes from the chat card's Build
// buttons (create_skill) or the vault's run detail.
import { loadWorkspace, putItem } from "./repo";
import { slugify, now } from "./util";
import { classifyTask, TASK_TYPES } from "./routing";
import type { Source } from "./types";

export type SkillInput = {
  title: string;
  scope: "me" | "team";
  task_types: string[];
  body_markdown: string;
  answers?: { question: string; answer: string }[];
  run_id?: string;
};

export async function createSkill(user: string, input: SkillInput, source: Source) {
  const ws = await loadWorkspace();
  const name = input.title.trim();
  if (!name) throw new Error("the skill needs a title");
  let tasks = input.task_types.map((t) => t.trim().toLowerCase().replace(/[\s-]+/g, "_")).filter((t) => TASK_TYPES[t]);
  if (!tasks.length) tasks = classifyTask(`${name} ${input.body_markdown}`).slice(0, 2);
  const answered = (input.answers ?? []).filter((a) => a.answer.trim());
  const body = [
    input.body_markdown.trim(),
    answered.length && !input.body_markdown.includes(answered[0].answer)
      ? `\n## Setup answers\n${answered.map((a) => `- ${a.question} ${a.answer.trim()}`).join("\n")}`
      : "",
  ].filter(Boolean).join("\n");
  const id = `sk-${slugify(name).slice(0, 32)}-${input.scope === "me" ? user : "team"}`;
  const prev = ws.items.find((i) => i.id === id);
  await putItem({
    id, type: "skill", scope: input.scope === "me" ? "me" : "team", owner: user, title: name, body, tasks,
    source, status: "active", createdAt: prev?.createdAt ?? now(), updatedAt: now(),
    runId: input.run_id && ws.runs.some((r) => r.id === input.run_id) ? input.run_id : prev?.runId,
  });
  return { id, name, tasks, updated: !!prev };
}

// "Your 30%" idea + setup answers -> the skill's text (same as the chat card).
export function automationBody(whatItSaves: string, answers: { question: string; answer: string }[]) {
  return [
    `What it saves: ${whatItSaves}`,
    "",
    "## Setup",
    ...answers.map((a) => `- ${a.question} ${a.answer.trim() || "(not answered yet: ask the user the first time)"}`),
  ].join("\n");
}
