# Config and secrets (live)

`wrangler.jsonc` holds ids and limits (public). Secrets are set in Cloudflare only:

| Name | What | Set by |
|---|---|---|
| `REALTIME_APP_SECRET` | Realtime SFU app `800b8c1d0a294754730fd033155bac59` secret | API at app creation (never shown) |
| `TURN_KEY_SECRET` | Realtime TURN key `956f9b1424c4544b78da499d9024196d` | API at key creation |
| `TOKEN_SECRET` | HMAC key for room, upload, adapter and tap tokens | random, set by API |
| `CF_ANALYTICS_TOKEN` | optional, Account Analytics Read; makes the cap exact | Yash, if he wants it |

Limits (vars): `CAP_WARN_GB` 500, `CAP_STOP_NEW_GB` 750, `CAP_HALT_GB` 900 (code caps it at 950),
`REC_MAX_GB` 8, `REC_RETENTION_DAYS` 30, `MAX_PEOPLE` 12. `DEV_HOST_EMAIL` is for local `wrangler dev`
only and must never be set in Cloudflare (it bypasses the host check, `src/worker/index.ts:112`).
