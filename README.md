# Persona

A shared context layer for AI tools. Claude or ChatGPT connect over MCP. Persona stores how you and your team work (voice, playbook, lessons), what you know about each account, and what happened last time, then hands each task only the relevant slice. Corrections become lessons; outcomes judge them.

- MCP endpoint: `/api/[DEMO_SECRET]/[user]/mcp`
- Vault: `/vault/[DEMO_SECRET]`
- Onboarding: `/start/[DEMO_SECRET]`
- Health: `/`

**Setup, connector steps, the standing instruction and the checklist are in [SETUP.md](SETUP.md).**

- [docs/DEMO.md](docs/DEMO.md): the 12-minute on-call demo (build a System from one great proposal, fictional data).
- [docs/VISION.md](docs/VISION.md): what Systems lead to, and what isn't built yet on purpose.
- [docs/PLAN-v8.md](docs/PLAN-v8.md): why Persona now tells one-offs, lessons and Systems apart, how Systems explain themselves, the three-section vault and starter System packs.
- [docs/PLAN-v9.md](docs/PLAN-v9.md): the lean protocol, handoffs, precedents and 13 tools.
- [docs/PLAN-v10.md](docs/PLAN-v10.md): Systems that run on a schedule, cards that teach, earned autonomy, and where the build differs from the vision.

Stack: Next.js (App Router) on Vercel · `mcp-handler` · Upstash Redis · Anthropic SDK (only for the optional paid upload path; onboarding is free in chat by default). `npm test` runs the test suite.

## Where this is going

[docs/VISION_100X.md](docs/VISION_100X.md): the 100x design. Reference only: each version's build prompt decides what gets built, and conflicts are listed in that version's plan.
