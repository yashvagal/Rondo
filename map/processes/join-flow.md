# Join flow (live)

1. **Host** opens `/` or `/h/<code>` (Cloudflare Access app "Rondo (hosts)"). The Worker re-checks the
   Access JWT (`hostEmail`, `src/worker/access.ts:43`) and `HOST_EMAILS`, then signs a host token
   (`src/worker/index.ts:146`).
2. **Guest** opens `/r/<code>` (Access bypass app). `POST /api/guest/rooms/<code>/knock` signs a guest
   token (`src/worker/index.ts:85`). No account, no storage.
3. Both connect `wss://.../ws/<code>?t=` (`src/worker/index.ts:289`). The Room DO puts guests in the
   lobby until a host admits them (or the waiting room is off), then sends a member token.
4. Media uses host or member tokens only (see [media](media.md)). Upload, adapter and tap tokens carry
   a `use` field and are refused everywhere else (`src/worker/tokens.ts:52`).
5. Removed people are stored as `removed:<pid>` and can't come back on the same token.
