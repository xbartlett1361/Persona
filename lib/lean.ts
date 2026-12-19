// The lean protocol: what the AI reads about each tool costs tokens in every chat where Persona is on,
// so tools advertise a compact shape while the server still validates (and forgives) the full input.
import { z } from "zod";
import { MERGED, LEGACY, renameRefs, type Group } from "./tool-names";

// A nested object the AI fills from a one-line shape instead of a full JSON Schema.
// The server-side schema is unchanged: validation, defaults and passthrough all still apply.
export function shaped<T extends z.ZodType>(schema: T, description: string): T {
  return schema.meta({ description, type: "object", properties: undefined, required: undefined, additionalProperties: undefined, anyOf: undefined } as never) as T;
}

// The same for a list of objects.
export function shapedList<T extends z.ZodType>(schema: T, description: string): T {
  return schema.meta({ description, type: "array", items: { type: "object" }, anyOf: undefined } as never) as T;
}

// What a merged call needs, read off the old tool's schema (sent only when a call gets it wrong).
function needs(schema: z.ZodType | undefined): string {
  const shape = (schema as unknown as { shape?: Record<string, z.ZodType> })?.shape;
  if (!shape) return "";
  const kind = (t: z.ZodType): string => {
    const j = z.toJSONSchema(t, { unrepresentable: "any" }) as { enum?: unknown[]; type?: string };
    return j.enum ? j.enum.join("|") : j.type ?? "any";
  };
  return Object.entries(shape).map(([k, t]) => `${k}${t.safeParse(undefined).success ? "?" : ""} (${kind(t)})`).join(", ");
}

type Cb = (args: Record<string, unknown>, extra: unknown) => unknown;
type Config = { inputSchema?: z.ZodType; description?: string } & Record<string, unknown>;
type Result = { content?: { type: string; text?: string }[] } & Record<string, unknown>;
const renamed = (r: unknown) => {
  const res = r as Result;
  return res?.content ? { ...res, content: res.content.map((c) => (c.type === "text" && c.text ? { ...c, text: renameRefs(c.text) } : c)) } : r;
};
const fail = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });

// Every tool: the root schema without $schema (one URL per tool the AI never needs), old names in its
// description and answers translated, and the 23 small tools folded into save / vault / system.
type Registrar = { registerTool: (name: string, config: Config, cb: never) => unknown };
// v10: every write may carry dedupe_key; a retry with the same key gets the first answer back instead of saving twice.
export type ReplayStore = { get: (key: string) => Promise<unknown | null>; put: (key: string, value: unknown) => Promise<void> };
export function leanServer<S extends Registrar>(server: S, opts: { replay?: ReplayStore } = {}): S {
  const members: Record<string, { schema?: z.ZodType; cb: Cb }> = {};
  const registered = new Set<Group>();
  const register = (name: string, config: Config, cb: Cb) =>
    server.registerTool(name, {
      ...config,
      ...(config.description ? { description: renameRefs(config.description) } : {}),
      ...(config.inputSchema instanceof z.ZodType ? { inputSchema: config.inputSchema.meta({ $schema: undefined } as never) } : {}),
    }, (async (args: Record<string, unknown>, extra: unknown) => renamed(await cb(args, extra))) as never);

  const registerGroup = (tool: Group) => {
    const g = MERGED[tool];
    const whats = Object.keys(g.members) as [string, ...string[]];
    // Field names only (their shapes are in the description), so a strict client still passes them through.
    const fields = Object.fromEntries([...new Set(Object.values(g.members).flatMap((old) =>
      Object.keys((members[old]?.schema as unknown as { shape?: object })?.shape ?? {})))].map((k) => [k, z.unknown().optional()]));
    const writes = !g.annotations.readOnlyHint;
    register(tool, {
      title: g.title, description: g.description, annotations: g.annotations,
      inputSchema: z.looseObject({ what: z.enum(whats), ...fields, ...(writes ? { dedupe_key: z.unknown().optional() } : {}) }),
    }, async (args, extra) => {
      const { what, ...rest } = args;
      const key = writes && opts.replay && typeof rest.dedupe_key === "string" && rest.dedupe_key.trim() ? `${tool}:${String(what)}:${rest.dedupe_key.trim().slice(0, 120)}` : undefined;
      if (key) { const was = await opts.replay!.get(key).catch(() => null); if (was) return was; }
      const out = await run(String(what), rest, extra);
      if (key && !(out as { isError?: boolean })?.isError) await opts.replay!.put(key, out).catch(() => undefined);
      return out;
    });
    const run = async (what: string, rest: Record<string, unknown>, extra: unknown) => {
      const old = (g.members as Record<string, string>)[String(what)];
      const m = old ? members[old] : undefined;
      if (!m) return fail(`${tool}: what must be one of ${whats.join(", ")}.`);
      const parsed = m.schema ? m.schema.safeParse(rest) : { success: true as const, data: rest };
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
        return fail(`${tool} (what "${what}") needs ${needs(m.schema)}. ${issues}`);
      }
      return m.cb(parsed.data as Record<string, unknown>, extra);
    };
  };

  return new Proxy(server, {
    get(target, prop) {
      if (prop !== "registerTool") {
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v; // methods run on the real server (private fields)
      }
      return (name: string, config: Config, cb: Cb) => {
        const l = LEGACY[name];
        if (!l) return register(name, config, cb);
        members[name] = { schema: config.inputSchema, cb };
        // Once every member is in, so the advertised field names cover them all.
        if (!registered.has(l.tool) && Object.values(MERGED[l.tool].members).every((m) => members[m])) { registered.add(l.tool); registerGroup(l.tool); }
      };
    },
  });
}
