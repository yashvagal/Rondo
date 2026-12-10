# Calla, Cairn and Minuet (Rondo side live; other sides tracked in their repos)

- **Calla calendar:** Calla's webhook (Settings > Developer > Webhooks, set up once by an admin with the
  URL and secret from the "Connect Calla" card) posts booking created, rescheduled, cancelled, requested
  and rejected to `/api/calla/hook` (Access bypass). `handleCallaHook` (`src/worker/calla.ts`) checks
  `X-Cal-Signature-256` (HMAC-SHA256 of the raw body), keeps only bookings whose organizer is a host, and
  stores them in `calla_bookings`. Every booking gets a Rondo room (from a Rondo link in the booking, else
  from the uid), so a Google Meet booking can move to Rondo by sending the guest link.
- **Cairn meeting log:** when a call with 2+ people and 2+ minutes ends, the Room DO (`finishCall`,
  `src/worker/room.ts:539`) posts a row to Cairn's "Rondo meetings" database (`src/worker/cairn.ts`):
  title, date, minutes, first names, kind, room code, recordings link. Never chat, captions or audio.
  Rooms owned by Nightingale or Curanostics addresses are never logged. Off until `CAIRN_API_KEY` is set.

- **Calla Video:** Calla computes `callaRoomCode(bookingUid)` (`src/worker/tokens.ts:93`) and uses
  `https://rondo.studiko.app/r/<code>` as the meeting link. Guests get a virtual room; the host's first
  visit (via `/h/<code>`) makes the `rooms` row. Hosts can check a code at `/api/host/calla-code?uid=`.
- **Minuet captions:** host gets a tap token (`src/worker/index.ts:209`). Minuet connects
  `wss://rondo.studiko.app/tap/<code>?t=`; the Room DO creates Realtime WebSocket adapters for each
  person's mic (`ensureAdapters`, `src/worker/room.ts:616`), downsamples PCM to 16 kHz mono and sends
  binary frames `[speaker index u16 LE][PCM s16le]` plus JSON `{t:"speakers"}`; Minuet sends back
  `{t:"caption", pid|index, text, final}` (`onTapMessage`, line 692). Adapter audio is billed egress
  (about 690 MB per speaker-hour at the SFU) and only runs while a tap is connected and captions are on.
