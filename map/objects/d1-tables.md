# D1 `rondo` tables (live)

Schema: `migrations/0001_init.sql`. Database id `6aebe3cb-2324-4f7c-b7c7-070dd2c638a9`.

| Table | Line | Holds | Written by | Read by |
|---|---|---|---|---|
| `rooms` | 0001_init.sql:3 | room code, title, kind (instant, named, calla), active flag, archived | host API `src/worker/index.ts:110`; Calla rows made on host join (`getOrCreateCallaRoom`); `active` by the Room DO `markActive` | host home, sockets, cron (active rooms for halt) |
| `usage_daily` | 0001_init.sql:16 | estimated Realtime egress bytes per UTC day | Room DO alarm flush (`addEstimate`, `src/worker/usage.ts`) | `computeUsage` |
| `cap_state` | 0001_init.sql:23 | single row id=1: current cap state for the month, last report | `checkUsage` `src/worker/usage.ts:133` | `currentCap` `src/worker/usage.ts:55` (cached 60 s per isolate) |
| `recordings` | 0001_init.sql:34 | recording or transcript, title, expiry (30 days) | Room DO `startRecording` `src/worker/room.ts:548`, `saveTranscript` `src/worker/room.ts:682` | host recordings API `src/worker/index.ts:210`, retention cron |
| `recording_tracks` | 0001_init.sql:48 | one row per person per recording: parts and bytes | upload route `src/worker/index.ts:182` | downloads |

Guests never cause D1 writes except through recording uploads (token-gated). Calla rooms seen by
guests are virtual until a host opens them.
