# How this map works

- `objects/` one card per stored thing: D1 tables, R2 prefixes, the Room Durable Object, config.
- `processes/` one card per flow or job: join, media, usage cap, retention, integrations.
- `effects.md` everything outside the repo that points in (Cloudflare resources, Access apps, other repos).
- Each card says its universe: **live** (in use), **leftover**, **ghost** (referenced but missing) or
  **product** (planned). Today every card is live unless it says otherwise.
- When code moves, re-point the `path:line` references in the same commit.
