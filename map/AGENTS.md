# Rondo map

Rondo is Studiko's internal video meetings app (rondo.studiko.app). This map is for agents about to
change it: open this file, then the card for what you are touching. The code is the source of truth;
cards cite `path:line`.

## Before any push

- A push to `main` starts Cloudflare Workers Builds (trigger `2bb4050b`, repo connection `2b0bfcf8`):
  `npm run build`, then `npm run deploy:ci` (D1 migrations on `rondo`, then `wrangler deploy`). It deploys
  production within a few minutes. Changes only to `*.md`, `map/*` or `replica/*` do not build.
- A new file in `migrations/` runs against the live D1 database on the next deploy.
- There are no GitHub Actions. The repo is public: never commit secrets (see [config](objects/config.md)).
- Checks before a push: both `tsc` configs, `npm test`, `npx vite build`, and `npm run lint` (Biome 1.9.4,
  rules in `biome.jsonc`, Dec 22). Lint must stay at 0; a deliberate exception carries a `biome-ignore` with its reason.

## Names that collide

- **Rondo = the app; "Realtime" / "calls" = Cloudflare's SFU.** The Cloudflare API still calls Realtime
  apps `calls/apps`; usage datasets are `callsUsageAdaptiveGroups` and `callsTurnUsageAdaptiveGroups`.
- **partytracks** is Cloudflare's media library (ISC), not ours; `/pt/*` is our gated proxy to it.
- **Calla rooms** are `c-` + 12 base32 chars derived from a Calla booking uid; the same derivation lives
  in Calla's video adapter (yashvagal/calla). Change both or neither.
- **Minuet tap** = the WebSocket Minuet (desktop app) opens to receive per-person audio and send captions.
- **cloudflare/orange** (now "Cloudflare Meet") was vetted as a starter; only the noise suppression
  piece came from it (PROVENANCE.md).

## Route

| If | Go to |
|---|---|
| how the map is laid out | [CONTEXT.md](CONTEXT.md) |
| a table or stored record | [objects/](objects/) cards, one per table, plus the room and calendar Durable Objects |
| the usage cap, cron, recordings retention | [processes/usage-cap.md](processes/usage-cap.md), [processes/retention.md](processes/retention.md) |
| who joins how (hosts, guests, tokens) | [processes/join-flow.md](processes/join-flow.md) |
| media and the Realtime proxy | [processes/media.md](processes/media.md) |
| Calla or Minuet hook-ups | [processes/integrations.md](processes/integrations.md) |
| what outside points in | [effects.md](effects.md) |
