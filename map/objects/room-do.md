# Room Durable Object (live)

`src/worker/room.ts`, class `Room`, one per room code (`idFromName(code)`), SQLite-backed, WebSocket
hibernation. Tags: `person`, `adapter`, `tap`.

- Storage keys: `meta` (title, waiting, locked, recording, transcript, endedAt), `chat` (last 200, text, a shared file with its signed link, or a GIPHY GIF link),
  `captions`, `adapters`, `ink` (drawings on the current shared screen, Dec 18), `admitted:<pid>`, `seen:<pid>`, `removed:<pid>`.
- Per-socket attachment holds the person (name, role, admitted, mic/cam, hand, track metadata).
- Internal routes (Worker only): `/halt` (cap), `/allowed?pid=` (media proxy and file upload check), `/file`
  (post a stored chat file as a message, Dec 10), `/status`
  (`src/worker/room.ts:135`).
- Messages: client switch at `src/worker/room.ts:454`; host-only actions from `case "admit"` (line 512)
  to `case "end"` (line 604). Roles come only from signed tokens forwarded by the Worker.
- Usage reports (`stats`) are clamped and flushed to D1 once a minute by `alarm()` (line 685).
- People list (`people()`, line 279, Dec 16): one entry per person, newest socket wins, closing sockets and
  the one inside `webSocketClose` are skipped (`onGone`, line 630). Before this, people who left stayed on
  screen as frozen tiles and a reconnect could show someone twice.
- A reconnecting socket starts with no tracks; the browser sends its last `tracks` message again after
  each `welcome` (`src/client/room/useRoomSocket.ts`).
- Browser side (Dec 18, `useRoomSocket.ts`): `leave()` closes the socket when the call is over for that
  person (called from `Call.tsx`), so the room drops them at once. A watchdog drops a socket that has heard
  nothing for 60 seconds (the room answers each 25-second ping with `pong`) and connects again.
- The room does not answer a browser-started close handshake (no `ws.close()` in `webSocketClose`); the
  browser's `leave()` and watchdog don't wait for it.
- Drawing on a shared screen (Dec 18): `ink` messages go to `onInk` (line 376). Strokes are checked by
  `src/shared/ink.ts` (`cleanStroke`, 0-1 coordinates, max 300 points, 5 colours, max 400 strokes), kept in
  storage and sent to everyone; the welcome carries them for late joiners. The sharer and hosts always draw;
  others once the sharer turns on "Others can draw" (`ink.open`, sent as `room.ink` in the state). Remove is
  for your own strokes (sharer and hosts any), clear for the sharer and hosts; laser dots are relayed to
  others and never kept. `followShare` (line 366) drops drawings when a different share starts and keeps
  them through a gap (a sharer's reconnect briefly shows no screen).
