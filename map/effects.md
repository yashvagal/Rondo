# What points in from outside (checked Dec 9, 2026)

| Thing | Where | Notes |
|---|---|---|
| Worker `rondo` | Cloudflare account d622bb8a (yashvagal@gmail.com), custom domain rondo.studiko.app | made by the first Workers Build |
| Workers Builds trigger | `2bb4050b-4767-4ff6-a351-1392c6de0912` on repo yashvagal/Rondo, build token "cairn build token" | |
| Access app "Rondo (hosts)" | `526dcff5`, rondo.studiko.app, policy "Rondo hosts - Yash" (4 addresses) | AUD in wrangler.jsonc |
| Access app "Rondo guest links" | `e59e9dde`, bypass for /r, /api/guest, /api/rec, /api/health, /ws, /pt, /adapter, /tap, /assets, /vendor, /favicon.svg | room tokens checked by the app |
| Realtime SFU app | `800b8c1d0a294754730fd033155bac59` | |
| Realtime TURN key | `956f9b1424c4544b78da499d9024196d` | |
| D1 `rondo`, R2 `rondo-recordings` | same account | lifecycle rule `rondo-retention-35d` |
| Postie D1 | `ops_reports` rows from host `rondo` | read by the status hub and Housekeeping tasks |
| Calla (yashvagal/calla) | Rondo video location builds `/r/c-...` links | must match `callaRoomCode` |
| Minuet (yashvagal/minuet) | tap client | plan in the Cairn Issues inbox |
| Studiko site Work page | links rondo.studiko.app | product: added at handoff |
