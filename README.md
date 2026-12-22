# NOTD

**Updating your to-do list is not on your to-do list.**

A small, single-user to-do app that stays out of your way. Add things in one line, ask Claude to add them for you, tick them off from a Home Screen widget, and let the list keep itself tidy.

**Live demo:** https://notd-demo.mohammad-mahrous.workers.dev  (password: `notd-demo-pass`). It runs on fake data that anyone can change and that is reset from time to time, so don't put anything private in it.

## What it does

- **Quick add.** Type `Fix login timeout +Platform @Ava #bug` and it files the item under the right workstream, person and tag.
- **Claude connection (MCP).** Add the app to Claude as a custom connector and manage your list in plain language: add, update, reorder, close and resolve.
- **Home Screen widget.** Ask Claude on your iPhone to build a widget that reads your list.
- **Web app.** Mobile-first, installable to the Home Screen, light mode only. Rows are shaded with their workstream colour. Drag to reorder.
- **The small things.** Tags, people with aliases, search, filters, group by (workstream, person, tag) and saved views.
- **Simple lifecycle.** `open → closed → resolved`. Closed items sink to the bottom until you resolve them in one tap.

## How it is built

Cloudflare Worker (TypeScript) with D1, Hono for the REST API, React + Vite + Tailwind for the web app, served by the same Worker. MCP over OAuth with `@cloudflare/workers-oauth-provider`. Tests run with Vitest. `SPEC.md` is the source of truth for behaviour.

## Run it locally

```bash
npm install
# create a password hash for the single owner login
node scripts/hash-password.ts
# put the printed value in .dev.vars (this file is gitignored):
#   OWNER_PASSWORD_HASH=pbkdf2-sha256$...
npx wrangler d1 migrations apply todo --local
npm run dev
npm test
```

## Deploy your own copy

You need a free Cloudflare account.

```bash
npx wrangler login
npx wrangler d1 create todo           # copy the database_id into wrangler.jsonc
npx wrangler kv namespace create OAUTH_KV   # copy the id into wrangler.jsonc
npx wrangler d1 migrations apply todo --remote
npx wrangler secret put OWNER_PASSWORD_HASH  # paste the hash from scripts/hash-password.ts
npm run deploy
```

Then open the URL Wrangler prints and sign in with your password.

## Connect it to Claude

In Claude, go to Settings, then Connectors, then Add custom connector, and enter `https://<your-worker-url>/mcp`. Sign in with your password on the consent page. You can add it to more than one Claude account; they all share the same list.

## Notes

- One owner, one password. There are no user accounts.
- Personal access tokens (Settings in the web app) let scripts call the REST API at `/api`. They are separate from the Claude connector's OAuth tokens.
- Licensed CC0 (public domain). See `LICENSE`.
