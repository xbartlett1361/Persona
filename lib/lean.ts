// The lean protocol: what the AI reads about each tool costs tokens in every chat where Persona is on,
// so tools advertise a compact shape while the server still validates (and forgives) the full input.
import { z } from "zod";

// A nested object the AI fills from a one-line shape instead of a full JSON Schema.
// The server-side schema is unchanged: validation, defaults and passthrough all still apply.
export function shaped<T extends z.ZodType>(schema: T, description: string): T {
  return schema.meta({ description, type: "object", properties: undefined, required: undefined, additionalProperties: undefined, anyOf: undefined } as never) as T;
}

// The same for a list of objects.
export function shapedList<T extends z.ZodType>(schema: T, description: string): T {
  return schema.meta({ description, type: "array", items: { type: "object" }, anyOf: undefined } as never) as T;
}

// Every tool's root schema without the $schema line (33 tools × one URL the AI never needs).
type Registrar = { registerTool: (name: string, config: { inputSchema?: unknown } & Record<string, unknown>, cb: never) => unknown };
export function leanServer<S extends Registrar>(server: S): S {
  return new Proxy(server, {
    get(target, prop) {
      if (prop !== "registerTool") {
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v; // methods run on the real server (private fields)
      }
      return (name: string, config: { inputSchema?: z.ZodType } & Record<string, unknown>, cb: never) =>
        target.registerTool(name, config.inputSchema instanceof z.ZodType ? { ...config, inputSchema: config.inputSchema.meta({ $schema: undefined } as never) } : config, cb);
    },
  });
}
