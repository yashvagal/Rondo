# Room Durable Object (live)

`src/worker/room.ts`, class `Room`, one per room code (`idFromName(code)`), SQLite-backed, WebSocket
hibernation. Tags: `person`, `adapter`, `tap`.

- Storage keys: `meta` (title, waiting, locked, recording, transcript, endedAt), `chat` (last 200, text, a shared file with its signed link, or a GIPHY GIF link),
  `captions`, `adapters`, `admitted:<pid>`, `seen:<pid>`, `removed:<pid>`.
- Per-socket attachment holds the person (name, role, admitted, mic/cam, hand, track metadata).
- Internal routes (Worker only): `/halt` (cap), `/allowed?pid=` (media proxy and file upload check), `/file`
  (post a stored chat file as a message, Dec 10), `/status`
  (`src/worker/room.ts:103`).
- Messages: client switch at `src/worker/room.ts:361`; host-only actions from `case "admit"` (line 433)
  to `case "end"` (line 525). Roles come only from signed tokens forwarded by the Worker.
- Usage reports (`stats`) are clamped and flushed to D1 once a minute by `alarm()` (line 606).
- People list (`people()`, line 269, Dec 16): one entry per person, newest socket wins, closing sockets and
  the one inside `webSocketClose` are skipped (`onGone`, line 551). Before this, people who left stayed on
  screen as frozen tiles and a reconnect could show someone twice.
- A reconnecting socket starts with no tracks; the browser sends its last `tracks` message again after
  each `welcome` (`src/client/room/useRoomSocket.ts`).
- Browser side (Dec 18, `useRoomSocket.ts`): `leave()` closes the socket when the call is over for that
  person (called from `Call.tsx`), so the room drops them at once. A watchdog drops a socket that has heard
  nothing for 60 seconds (the room answers each 25-second ping with `pong`) and connects again.
- The room does not answer a browser-started close handshake (no `ws.close()` in `webSocketClose`); the
  browser's `leave()` and watchdog don't wait for it.
