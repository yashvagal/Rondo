# Usage cap (live, critical)

Realtime: 1,000 GB/month free (SFU + TURN), then billed $0.05/GB with no stop. Rondo stops itself.

- Inputs: browser `stats` reports (bytes received, clamped at 30 Mbps, `src/worker/usage.ts:37`), exact
  adapter bytes metered in the Room DO, times 1.2; plus Cloudflare GraphQL when `CF_ANALYTICS_TOKEN` is set.
- Cron `*/15 * * * *` runs `checkUsage` (`src/worker/usage.ts:133`): writes `cap_state`, reports to
  Postie `ops_reports` (host `rondo`, kind `rondo-usage`) on change or every 6 hours, and on `halt` ends
  every active room.
- States: warn 500 GB (banner), stop_new 750 GB (knock and new joins refused), halt 900 GB (proxy 503,
  calls end). Thresholds in `thresholds()` (line 17).
- Postie D1 is bound as `POSTIE_DB` (database `264e0d8c-...`), same pattern as Minuet's worker.
