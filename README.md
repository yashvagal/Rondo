# Rondo

Rondo is Studiko's internal video meetings app: a room link per meeting, guests join from a browser
without an account, the host lets them in. It runs entirely on Cloudflare:

- **Media:** Cloudflare Realtime SFU (plus Realtime TURN). Browsers send and receive audio and video
  through the SFU; nothing passes through our servers.
- **App:** one Cloudflare Worker with static assets (the React client) and a Durable Object per room
  (lobby, chat, hands, reactions, host controls, recording switch, captions).
- **Data:** D1 `rondo` (rooms, usage, recording index), R2 `rondo-recordings` (per-person audio and
  transcripts, kept 30 days).

Internal tool, not sold. Hosts sign in through Cloudflare Access at `rondo.studiko.app`; guest links
(`/r/<code>`) are public on purpose and every guest waits in the lobby until a host lets them in.

## Features

Room links (instant or named), waiting room with admit and deny, lock, screen share, chat, raised
hands, reactions, host mute, mute everyone, remove, background blur (MediaPipe, on device), noise
suppression (RNNoise, on device), simulcast video (each viewer pulls only the size it shows),
per-person audio recording to R2, live captions through Minuet (per-person audio via the Realtime
WebSocket adapter), light and dark themes, phone and desktop layouts. Calla bookings can use a Rondo
room derived from the booking uid (`c-<12 chars>`, see `callaRoomCode`).

## The usage cap (read before changing limits)

Realtime gives 1,000 GB of egress a month free (SFU and TURN combined) and then **bills** $0.05/GB; it
does not stop. Rondo stops itself first. A cron every 15 minutes adds up what browsers report receiving
(times 1.2) and, when `CF_ANALYTICS_TOKEN` is set, Cloudflare's own GraphQL numbers, and takes the larger:

| Used this month | Rondo does |
|---|---|
| 500 GB (`CAP_WARN_GB`) | Report to Postie `ops_reports` (kind `rondo-usage`), banner for hosts |
| 750 GB (`CAP_STOP_NEW_GB`) | Nobody new can join; calls in progress finish |
| 900 GB (`CAP_HALT_GB`, never above 950) | Every call ends, the media proxy refuses everything |

It also reports every 6 hours. Months are UTC calendar months.

## Layout

```
src/worker/   index.ts (routes, cron), room.ts (Durable Object), proxy.ts (media signaling proxy),
              usage.ts (cap), access.ts (Access JWT check), tokens.ts (room tokens), audio.ts (adapter PCM)
src/client/   pages/ (Home, Join, Call), room/ (socket and media hooks), media/ (blur, noise, recorder)
migrations/   D1 schema
scripts/      vendor.mjs: pinned, hash-checked third-party runtime files
map/          system map for agents (start at map/AGENTS.md)
```

## Build and deploy

Cloudflare Workers Builds deploys `main`: `npm ci && npm run build`, then `npm run deploy:ci`
(D1 migrations, then `wrangler deploy`). No GitHub Actions.

```sh
npm ci
npm run typecheck && npm test
npm run build
```

Secrets live only in Cloudflare (Worker settings): `REALTIME_APP_SECRET`, `TURN_KEY_SECRET`,
`TOKEN_SECRET`, optional `CF_ANALYTICS_TOKEN` (Account Analytics Read). Never commit them.

## Contributions

This repository is public so its builds are free. It is not open to outside contributions.

(c) StudiUp, LLC. All rights reserved except the third-party parts listed in THIRD_PARTY_NOTICES.md.
