# Calla and Minuet (Rondo side live; other sides tracked in their repos)

- **Calla Video:** Calla computes `callaRoomCode(bookingUid)` (`src/worker/tokens.ts:93`) and uses
  `https://rondo.studiko.app/r/<code>` as the meeting link. Guests get a virtual room; the host's first
  visit (via `/h/<code>`) makes the `rooms` row. Hosts can check a code at `/api/host/calla-code?uid=`.
- **Minuet captions:** host gets a tap token (`src/worker/index.ts:155`). Minuet connects
  `wss://rondo.studiko.app/tap/<code>?t=`; the Room DO creates Realtime WebSocket adapters for each
  person's mic (`ensureAdapters`, `src/worker/room.ts:585`), downsamples PCM to 16 kHz mono and sends
  binary frames `[speaker index u16 LE][PCM s16le]` plus JSON `{t:"speakers"}`; Minuet sends back
  `{t:"caption", pid|index, text, final}` (`onTapMessage`, line 661). Adapter audio is billed egress
  (about 690 MB per speaker-hour at the SFU) and only runs while a tap is connected and captions are on.
