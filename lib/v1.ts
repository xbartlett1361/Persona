// OLD (v1) data shape: one JSON document. Kept only so the migration can read it.
// The shape of everything Persona remembers. It all lives in ONE JSON document in Redis.

export type Scope = "me" | "team";

export type Lesson = {
  id: string;
  rule: string; // one short rule, e.g. "Never open a proposal with our credentials"
  scope: Scope; // "me" = only the person who saved it, "team" = everyone
  user: string; // who saved it
  client?: string; // client slug, if the lesson only applies to one client
  createdAt: string;
};

export type Example = {
  id: string;
  title: string;
  content: string; // a finished piece of work the user approved
  client?: string; // client slug, if it was for a specific client
  user: string;
  createdAt: string;
};

export type Vault = {
  profiles: { [user: string]: { [section: string]: string } }; // personal: voice, preferences
  team: { [section: string]: string }; // agency voice and skills (proposal, email, research...)
  clients: { [clientSlug: string]: { name: string; brief: string } };
  lessons: Lesson[];
  examples: Example[];
};
