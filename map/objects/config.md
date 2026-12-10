# Config and secrets (live)

`wrangler.jsonc` holds ids and limits (public). Secrets are set in Cloudflare only:

| Name | What | Set by |
|---|---|---|
| `REALTIME_APP_SECRET` | Realtime SFU app `800b8c1d0a294754730fd033155bac59` secret | API at app creation (never shown) |
| `TURN_KEY_SECRET` | Realtime TURN key `956f9b1424c4544b78da499d9024196d` | API at key creation |
| `TOKEN_SECRET` | HMAC key for room, upload, adapter and tap tokens | random, set by API |
| `CF_ANALYTICS_TOKEN` | Account Analytics Read only; makes the usage meter exact (GraphQL Realtime egress) | API, Dec 9: account token "Rondo usage meter (read only)" (id 0b98977a...), never shown |
| `CAIRN_API_KEY` | optional, Cairn Studiko workspace token (read and write); turns on the meeting log | Yash, in the Cloudflare dashboard |

`HOST_EMAILS`: exact addresses are admins (Yash's four); `@domain` entries let everyone at that domain host
their own meetings (`@nightingalesolution.com` since Dec 9). Parsed in `src/worker/hosts.ts`; an empty list
lets nobody host. The Access policy "Rondo hosts - Yash" must match (it includes the same domain).
`CAIRN_URL` and `CAIRN_MEETINGS_DB` (vars) point at the "Rondo meetings" database in Cairn.
The Calla webhook secret is not stored: it is derived from `TOKEN_SECRET` (`callaHookSecret`).

Limits (vars): `CAP_WARN_GB` 500, `CAP_STOP_NEW_GB` 750, `CAP_HALT_GB` 900 (code caps it at 950),
`REC_MAX_GB` 8, `REC_RETENTION_DAYS` 30, `MAX_PEOPLE` 12. `DEV_HOST_EMAIL` is for local `wrangler dev`
only and must never be set in Cloudflare (it bypasses the host check, `src/worker/index.ts:146`).
