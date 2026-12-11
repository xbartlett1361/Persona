# Persona demo

A disposable demo of Persona, a shared context layer for AI tools. Claude or ChatGPT connect over MCP. Persona stores the user's voice and skills, client briefs and lessons, and hands each task only the relevant slice. Corrections become lessons, saved for one person or for the whole team.

- MCP endpoint: `/api/[DEMO_SECRET]/[user]/mcp`
- Live vault: `/vault/[DEMO_SECRET]`

**Setup, connector steps, standing instructions and the pre-call checklist are in [SETUP.md](SETUP.md).**

Stack: Next.js (App Router) on Vercel · `mcp-handler` · Upstash Redis. No AI calls from the server and no auth beyond the secret in the URL.
