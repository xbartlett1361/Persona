// What the vault web page talks to.
//   GET                -> the whole vault as JSON (polled every 2 seconds)
//   GET ?download=1    -> the same, as a downloadable file (Export JSON)
//   POST {action: ...} -> edit, delete, reset, save as demo start, or clear all
import { getVault, updateVault, resetVault, saveAsDemoStart, clearVault, isValidSecret, storageMode, normalizeSection } from "@/lib/store";
import type { Vault } from "@/lib/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ secret: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { secret } = await params;
  if (!isValidSecret(secret)) return new Response("Not found", { status: 404 });
  const vault = await getVault();

  if (new URL(req.url).searchParams.get("download")) {
    return new Response(JSON.stringify(vault, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="persona-vault-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  }
  return Response.json({ vault, storage: storageMode }, { headers: { "Cache-Control": "no-store" } });
}

// The things the page can ask for.
type Body =
  | { action: "reset" | "saveStart" | "clear" }
  | { action: "delete"; kind: Kind; ref: Ref }
  | { action: "edit"; kind: Kind; ref: Ref; fields: Record<string, string> };
type Kind = "profile" | "team" | "client" | "lesson" | "example";
type Ref = { user?: string; section?: string; slug?: string; id?: string };

export async function POST(req: Request, { params }: Ctx) {
  const { secret } = await params;
  if (!isValidSecret(secret)) return new Response("Not found", { status: 404 });
  const body = (await req.json()) as Body;

  if (body.action === "reset") return Response.json({ vault: await resetVault(), storage: storageMode });
  if (body.action === "saveStart") return Response.json({ vault: await saveAsDemoStart(), storage: storageMode });
  if (body.action === "clear") return Response.json({ vault: await clearVault(), storage: storageMode });

  const vault = await updateVault((v) => {
    if (body.action === "delete") remove(v, body.kind, body.ref);
    if (body.action === "edit") edit(v, body.kind, body.ref, body.fields);
  });
  return Response.json({ vault, storage: storageMode });
}

function remove(v: Vault, kind: Kind, ref: Ref) {
  if (kind === "profile" && ref.user && ref.section) delete v.profiles[ref.user]?.[ref.section];
  if (kind === "team" && ref.section) delete v.team[ref.section];
  if (kind === "client" && ref.slug) delete v.clients[ref.slug];
  if (kind === "lesson") v.lessons = v.lessons.filter((l) => l.id !== ref.id);
  if (kind === "example") v.examples = v.examples.filter((e) => e.id !== ref.id);
}

function edit(v: Vault, kind: Kind, ref: Ref, f: Record<string, string>) {
  if (kind === "profile" && ref.user && ref.section && v.profiles[ref.user]) {
    v.profiles[ref.user][ref.section] = f.content;
  }
  if (kind === "team" && ref.section) v.team[normalizeSection(ref.section)] = f.content;
  if (kind === "client" && ref.slug && v.clients[ref.slug]) {
    v.clients[ref.slug] = { name: f.name || v.clients[ref.slug].name, brief: f.brief };
  }
  if (kind === "lesson") {
    const l = v.lessons.find((l) => l.id === ref.id);
    if (l) {
      l.rule = f.rule;
      if (f.scope === "me" || f.scope === "team") l.scope = f.scope;
    }
  }
  if (kind === "example") {
    const e = v.examples.find((e) => e.id === ref.id);
    if (e) Object.assign(e, { title: f.title, content: f.content });
  }
}
