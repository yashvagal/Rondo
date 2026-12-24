# What points in from outside (checked Dec 9, 2026)

| Thing | Where | Notes |
|---|---|---|
| Worker `rondo` | Cloudflare account d622bb8a (yashvagal@gmail.com), custom domain rondo.studiko.app | made by the first Workers Build |
| Workers Builds trigger | `2bb4050b-4767-4ff6-a351-1392c6de0912` on repo yashvagal/Rondo, build token "cairn build token" | |
| Access app "Rondo (hosts)" | `526dcff5`, rondo.studiko.app, policy "Rondo hosts - Yash" (Yash's 10 addresses plus the nightingalesolution.com domain, 30-day sessions) | AUD in wrangler.jsonc |
| Access app "Rondo guest links" | `e59e9dde`, bypass for /r, /api/guest, /api/rec, /api/files (Dec 10), /api/health, /ws, /pt, /adapter, /tap, /assets, /vendor, /favicon.svg | room tokens checked by the app |
| Realtime SFU app | `800b8c1d0a294754730fd033155bac59` | |
| Realtime TURN key | `bbf381c7917a53516b0a0ded0f08a31a` ("rondo-relay", Dec 18) | old key 956f9b14 and an empty 69a6adb9 deleted Dec 18 on Yash's yes |
| D1 `rondo`, R2 `rondo-recordings` | same account | lifecycle rule `rondo-retention-35d` |
| Postie D1 | `ops_reports` rows from host `rondo` | read by the status hub and Housekeeping tasks |
| Calla (yashvagal/calla) | Rondo video location builds `/r/c-...` links | must match `callaRoomCode` |
| Calla webhook | Yash's Calla account posts bookings to `/api/calla/hook` | set up from the "Connect Calla" card |
| Cairn "Rondo meetings" (Nightingale) | database da8f78ea-0e07-4b0a-baba-114cb4a8ca57, Nightingale workspace; Nightingale and Curanostics rooms only | written with the Nightingale Cairn token pasted on the home page |
| Cairn "Rondo meetings" | database e0bdf1d1-8c3e-48c0-9e2c-c3b177aae9ff, Studiko workspace | written with the Cairn token pasted on the home page (or CAIRN_API_KEY) |
| Access policy "Rondo hosts - Yash" | also includes the domain nightingalesolution.com (Dec 9); guest app also bypasses /api/calla/* | |
| Minuet (yashvagal/minuet) | tap client | plan in the Cairn Issues inbox |
| Studiko site Work page | links rondo.studiko.app | product: added at handoff |
