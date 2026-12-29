# Calla, Cairn and Minuet (Rondo side live; other sides tracked in their repos)

- **Calla calendar:** Calla's webhook (Settings > Developer > Webhooks, set up once by an admin with the
  URL and secret from the "Connect Calla" card) posts booking created, rescheduled, cancelled, requested
  and rejected to `/api/calla/hook` (Access bypass). `handleCallaHook` (`src/worker/calla.ts`) checks
  `X-Cal-Signature-256` (HMAC-SHA256 of the raw body), keeps only bookings whose organizer is a host, and
  stores them in `calla_bookings`. Every booking gets a Rondo room (from a Rondo link in the booking, else
  from the uid), so a Google Meet booking can move to Rondo by sending the guest link.
- **Calendar feed:** a host pastes their calendar's private iCal address (Google "Secret address in iCal
  format" or an Outlook ICS link) on the home page. It is checked, then stored encrypted in `calendar_feeds`.
  The `CalendarFeed` Durable Object (`src/worker/calendar.ts`, one per owner email) fetches and parses it with
  ical.js (recurring meetings, time zones, skipped and moved occurrences), caches the next 8 days in memory
  for 10 minutes, and never writes events to storage. Parsing lives in a Durable Object because a busy
  calendar needs more CPU than a free-plan Worker request allows. "Start in Rondo" on an event makes a named
  room once per occurrence (`calendarRoomCode(owner, uid@start)`), owned by that host. Calla bookings at the
  same start time are shown once (the Calla row wins).
- **Google Calendar sign-in:** for Workspace accounts where the admin has turned the secret iCal address
  off (Curanostics keeps outside sharing at free/busy, company-wide). An admin pastes an OAuth client
  (Curanostics Cloud project `cura-projects`, audience Internal, redirect
  `https://rondo.studiko.app/api/host/google/callback`) into the home page once; it is stored encrypted in
  `settings` (`google_oauth_client`). "Connect Google Calendar" runs `handleGoogle` (`src/worker/index.ts`,
  `src/worker/google.ts`): signed state plus a same-browser cookie, scope `calendar.events.readonly`,
  offline access. The refresh token is sealed into `calendar_feeds` (`google:` prefix), filed under the
  Google address when it is one of the host's own (so Curanostics stays a private owner). Events are read
  live from the Calendar API (expanded occurrences; cancelled, declined, out-of-office and working-location
  entries dropped) and never stored. Disconnect revokes the token at Google.
  Since Dec 19 there is one OAuth client per company (`GOOGLE_ORGS` in `src/worker/google.ts`): Curanostics keeps
  the `google_oauth_client` key, Nightingale uses `google_oauth_client:nightingalesolution.com`; `?org=` picks one
  for setup and Connect, the signed state carries it, and the sealed link stores `o` (org) and `w` (may edit).
  New connections ask for `calendar.events` (see and edit); old read-only ones keep reading and show "Allow edits".
- **Swap Google Meet for Rondo** (Dec 19, `src/worker/gswap.ts`, `handleSwap` in `src/worker/index.ts`,
  `src/client/pages/SwapMeet.tsx`): `GET /api/host/google/swap` lists the next 120 days of timed events with a
  Meet link that each connected Google account organizes (`pickSwappable`); the host ticks which. `POST` re-reads
  that list, makes the Rondo room keyed like the home page (`roomEventId`: `series:<id>` for repeating, else
  `<id>@<start>`), and patches each event with `conferenceDataVersion=1&sendUpdates=none`: Meet removed, location
  set to the guest link, one "Join on Rondo" line added to the notes. A repeating meeting is patched once on its
  series. Calendar events carry `series` (`CalEvent`, `src/worker/calendar.ts`) so every occurrence opens one room.
  Automatic swap (Dec 19, Yash's choice instead of an org-wide Google Admin change): the 15-minute cron runs
  `autoSwap` (`src/worker/index.ts`) for admin calendars connected with edit access: invites created after
  `auto_swap.since` (`pickAuto`, by the event's `created` time) are swapped the same way, at most 20 a run, and each
  event id goes into `auto_swapped` so it is never swapped twice (Meet put back by hand stays). A calendar seen for
  the first time starts now. The home page's swap panel has a per-calendar switch (`PUT /api/host/google/swap/auto`).
  **Back to Google Meet (Dec 29, Yash: "for now"):** migration `0007_back_to_meet.sql` turned the automatic swap off on
  every connected calendar and set `settings.meet_restore` ("pending", then "on"). While it is on, every cron run's
  `restoreMeetJob` (`src/worker/index.ts`, `restoreMeet`/`restorePatch` in `gswap.ts`) keeps upcoming invites the admin
  organizes on Meet: one that points at Rondo gets a Meet link if it has none, the Rondo location is cleared, and the
  "Join on Rondo" line and Calla's "Where:" + Rondo link come out of the notes, quietly, up to 30 a calendar a run.
  New Calla bookings still carry Rondo in Calla's own emails until Calla's location setting changes. Going back to
  Rondo (the swap panel's switch, or a manual swap) sets it "off" (`stopKeepingMeet`).
  Calendar rooms revive (`ON CONFLICT ... archived = 0`) when swapped again, since the daily cleanup may archive them.
- **Files in call chat (Dec 10):** anyone let into the call (host or member token, then the Room DO's
  `/allowed`) can share pictures, video, audio, PDFs, Office, text and zip files up to 25 MB each (60 files or
  300 MB per room per day). The Worker stores the file (`src/worker/files.ts`), then posts it to the Room DO
  (`/file`), which adds a chat message with a signed link. HTML, SVG and scripts are refused. Hosts see shared
  files on the home page for 30 days. Private owners get a banner not to share patient or study data.
- **GIF search in call chat (Dec 10, GIPHY):** an admin pastes a free GIPHY key on the host home (`PUT /api/host/gifs`,
  `src/worker/gifs.ts`), stored in `settings` as `giphy_key`. The Room DO sends it as `gifKey` in the welcome message to
  people let in. Searches and GIF loads go straight from the browser to GIPHY, as GIPHY's terms require (no proxying or
  re-hosting); the page's CSP allows `https://api.giphy.com` (connect) and `https://*.giphy.com` (images) in both
  `src/worker/index.ts` (`CSP`) and `public/_headers`. A posted GIF is a chat message with `gif: {url, w, h, title}`;
  `cleanGif` only accepts https links on media*.giphy.com or i.giphy.com ending in .gif or .webp. Free key: 100
  searches an hour for everyone together. Tenor's API closed June 30, 2026, so GIPHY is the only option used.
- **Cairn meeting notes:** when a call with 2+ people and 2+ minutes ends, the Room DO (`finishCall`,
  `src/worker/room.ts:1030`) posts a row to a "Rondo meetings" database in Cairn (`src/worker/cairn.ts`):
  title, date, minutes, first names, kind, room code, recordings link, and as the row's page the notes from
  `meetingNotes` (`src/worker/notes.ts`): poll results, questions with upvotes, the pinned message and links
  from public chat in that call, taken before the activity is cleared. Never private messages, files,
  captions or audio. Breakout rooms are never logged.
  Two companies kept apart (`cairnOrgFor`): rooms owned by Nightingale or Curanostics addresses go only to the
  Nightingale workspace (`CAIRN_MEETINGS_DB_NIGHTINGALE`), every other room only to Studiko
  (`CAIRN_MEETINGS_DB`). Each has its own token, pasted by an admin on the home page (`PUT /api/host/cairn?org=`),
  sealed in D1 `settings` as `cairn_key` / `cairn_key:nightingale`. Before saving, the token must read its own
  database and must NOT reach the other one (so an "All my workspaces" token is refused). The `CAIRN_API_KEY`
  secret, if set, overrides the Studiko token only.
- **Company backgrounds:** `GET /api/host/rooms/:code/brand` returns `nightingale` for Nightingale or
  Curanostics rooms, else `studiko`; the join screen puts it in `roomBrand$` and the picker offers only that
  company's background (guests get none). A saved background of the other company falls back to blur for
  that room without changing the saved choice (`src/client/media/local.ts`).

- **Calla Video:** Calla computes `callaRoomCode(bookingUid)` (`src/worker/tokens.ts:93`) and uses
  `https://rondo.studiko.app/r/<code>` as the meeting link. Guests get a virtual room; the host's first
  visit (via `/h/<code>`) makes the `rooms` row. Hosts can check a code at `/api/host/calla-code?uid=`.
- **Minuet captions:** host gets a tap token (`src/worker/index.ts:256`). Minuet connects
  `wss://rondo.studiko.app/tap/<code>?t=`; the Room DO creates Realtime WebSocket adapters for each
  person's mic (`ensureAdapters`, `src/worker/room.ts:651`), downsamples PCM to 16 kHz mono and sends
  binary frames `[speaker index u16 LE][PCM s16le]` plus JSON `{t:"speakers"}`; Minuet sends back
  `{t:"caption", pid|index, text, final}` (`onTapMessage`, line 727). Adapter audio is billed egress
  (about 690 MB per speaker-hour at the SFU) and only runs while a tap is connected and captions are on.
- **Minuet screen catcher:** Minuet (Windows) watches browser windows whose title has "· Rondo" and reads
  the call screen's accessibility labels: "<name> is presenting" (a screen-reader-only status in
  `src/client/pages/Call.tsx`, there at every width because the Present button hides under 860px),
  "You're presenting to everyone" / "Stop presenting" for the user's own share, and the tile label
  "<name>'s screen" (`src/client/components/Tile.tsx:85`). Renaming those strings or the "· Rondo" title
  suffix breaks Minuet's slide catching (yashvagal/minuet `meeting_speakers.rs`, `parse_rondo_sharing`).
  Since Dec 23 the Present button reads "Present instead of <name>" while someone else shares (presenting takes
  over), so only the screen-reader status says "<name> is presenting"; and once a call is over the tab title
  becomes "Rondo: meeting ended" (no "· Rondo"), so Minuet and other note takers see the call has ended.
