# D1 `rondo` tables (live)

Schema: `migrations/0001_init.sql`. Database id `6aebe3cb-2324-4f7c-b7c7-070dd2c638a9`.

| Table | Line | Holds | Written by | Read by |
|---|---|---|---|---|
| `rooms` | 0001_init.sql:3 | room code, title, kind (instant, named, calla), active flag, archived, parent (breakout rooms only, 0005_breakout_parent.sql) | host API `src/worker/index.ts:145`; Calla rows made on host join (`getOrCreateCallaRoom`); `active` by the Room DO `markActive` | host home, sockets, cron (active rooms for halt) |
| `usage_daily` | 0001_init.sql:16 | estimated Realtime egress bytes per UTC day | Room DO alarm flush (`addEstimate`, `src/worker/usage.ts`) | `computeUsage` |
| `cap_state` | 0001_init.sql:23 | single row id=1: current cap state for the month, last report | `checkUsage` `src/worker/usage.ts:133` | `currentCap` `src/worker/usage.ts:55` (cached 60 s per isolate) |
| `recordings` | 0001_init.sql:34 | recording or transcript, title, expiry (30 days) | Room DO `startRecording` `src/worker/room.ts:613`, `saveTranscript` `src/worker/room.ts:748` | host recordings API `src/worker/index.ts:582`, retention cron |
| `calla_bookings` | 0002_calla_bookings.sql:4 | upcoming Calla bookings a host organizes: uid, room code, title, times, status, organizer email, attendee first and last names (no emails), location, outside join link | Calla webhook `handleCallaHook` `src/worker/calla.ts` (signed) | host home "Next up" and "This week", `mayHost`, guest page title; rows deleted 2 days after the end by the cron |
| `calendar_feeds` | 0003_calendar_feeds.sql:4 | one row per host: their private iCal address or a Google refresh token (`google:` prefix), AES-GCM encrypted with a key derived from TOKEN_SECRET, plus a label and last error | `PUT /api/host/calendar` (`handleCalendar`) and the Google callback (`handleGoogle`, `src/worker/index.ts`) | calendar routes; events themselves are never stored |
| `settings` | 0003_calendar_feeds.sql:14 | small facts: `calla_hook_seen` (a signed Calla call arrived), `calla_last_ignored_organizer`, `google_oauth_client` (encrypted Client ID and secret), `giphy_key` (GIPHY key for GIF search, plain: browsers in a call get it anyway) | `handleCallaHook`, `PUT /api/host/google/setup`, `PUT /api/host/gifs` | `/api/host/me` (`callaLinked`, `googleReady`, `gifsReady`), Google sign-in, Room DO welcome (`gifKey`) |
| `auto_swap` | 0006_auto_swap.sql:3 | per calendar: automatic Meet-to-Rondo swap on or off, since when, last run | `autoSwap` and `handleAutoSwap` in `src/worker/index.ts` | cron, home swap panel |
| `auto_swapped` | 0006_auto_swap.sql:13 | event ids already swapped automatically, never touched again | `autoSwap` | cron |
| `chat_files` | 0004_chat_files.sql:4 | files shared in call chat: room, name, server-picked type, bytes, uploader display name, expiry (30 days) | upload route `handleFileUpload` (`src/worker/index.ts:475`), after the token and the Room DO `/allowed` check | signed download `/api/files/<room>/<id>`, host list `/api/host/files`, retention cron `expireFiles` |
| `recording_tracks` | 0001_init.sql:48 | one row per person per recording: parts and bytes | upload route `src/worker/index.ts:555` | downloads |

Room list cleanup (Dec 19, `src/worker/cleanup.ts`, `roomCleanup` and `autoCleanup` in `src/worker/index.ts`):
once a day the cron sets `rooms.archived = 1` on an admin's rooms that weren't used (or made) in the last day and have nothing
tied to them (not the personal room, no live call, no kept recordings or chat files, no upcoming Calla booking,
no event in a connected calendar in the next 120 days pointing at it). If any calendar can't be read, nothing is
removed. `GET /api/host/rooms/cleanup` previews; `POST` runs it now. Archived rooms' links stop working.

`rooms.created_by` is the owner email; it decides who sees a room and its recordings (admins see rooms of
every admin address). Calla rooms belong to the booking's organizer when Calla sent the booking.

Guests never cause D1 writes except through recording uploads (token-gated). Calla rooms seen by
guests are virtual until a host opens them.
