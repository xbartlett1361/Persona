// The onboarding page's server side.
//   POST multipart (files[], text, user)            -> learn from uploads / pasted text
//   POST {action: "learnImport", importId}          -> learn from a Google import
//   POST {action: "save", user, learned, corrections}
//   POST {action: "pitch", user, prospect, notes, kind}
//   POST {action: "correct", user, prospect, notes, kind, text, scope}
import { WRONG_SECRET, normalizeUser } from "@/lib/util";
import { loadWorkspace, putMember, logError } from "@/lib/repo";
import { extractFile, type Doc } from "@/lib/extract";
import { learnFromDocs, saveLearned, pitch, correctAndRegenerate, type Part } from "@/lib/onboard";
import { takeImport } from "@/lib/google";
import type { Learned } from "@/lib/prompts";

import { scoped, currentAccess, denied } from "@/lib/access";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // Claude can take a minute or two on a big batch of files

type Ctx = { params: Promise<{ secret: string }> };

async function postImpl(req: Request, { params }: Ctx) {
  if (!currentAccess()) return Response.json({ error: WRONG_SECRET }, { status: 403 });
  let step = "learn";
  try {
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const form = await req.formData();
      const docs: Doc[] = [];
      for (const f of form.getAll("files")) {
        if (typeof f === "string") continue;
        docs.push(...(await extractFile(f.name, new Uint8Array(await f.arrayBuffer()))));
      }
      const text = String(form.get("text") ?? "").trim();
      if (text) docs.push({ name: "Pasted text", kind: "document", text });
      return Response.json(await learnFromDocs(await loadWorkspace(), docs));
    }
    const b = await req.json();
    step = b.action;
    const user = normalizeUser(b.user ?? "") || "xander";
    switch (b.action) {
      case "name": {
        // Keep the capitals someone typed as their display name (only for an existing member).
        const ws = await loadWorkspace();
        const m = ws.members.find((x) => x.id === user);
        const name = String(b.name ?? "").trim().slice(0, 40);
        if (m && name && normalizeUser(name) === user && m.name !== name) await putMember({ ...m, name });
        return Response.json({ ok: true, member: !!m });
      }
      case "learnImport":
        return Response.json(await learnFromDocs(await loadWorkspace(), await takeImport(String(b.importId))));
      case "save":
        return Response.json(await saveLearned(user, b.learned as Learned, (b.corrections ?? []) as { part: Part; text: string }[]));
      case "pitch":
        return Response.json(await pitch({ user, prospect: String(b.prospect ?? ""), notes: b.notes, kind: b.kind }));
      case "correct":
        return Response.json(await correctAndRegenerate({ user, prospect: String(b.prospect ?? ""), notes: b.notes, kind: b.kind, text: String(b.text ?? ""), scope: b.scope === "team" ? "team" : "me" }));
      default:
        return Response.json({ error: `unknown action "${b.action}"` }, { status: 400 });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError(`onboarding ${step}`, msg).catch(() => {});
    return Response.json({ error: `Couldn't ${step === "learn" || step === "learnImport" ? "read your files" : step === "save" ? "save" : "write the draft"}: ${msg}` }, { status: 500 });
  }
}

// Pinned to the workspace that was active when the request arrived.
export const POST = (req: Request, ctx: Ctx) => guarded(async () => scoped((await ctx.params).secret, () => postImpl(req, ctx), denied, req));
