# Room Durable Object (live)

`src/worker/room.ts`, class `Room`, one per room code (`idFromName(code)`), SQLite-backed, WebSocket
hibernation. Tags: `person`, `adapter`, `tap`.

- Storage keys: `meta` (title, waiting, locked, recording, transcript, endedAt), `chat` (last 200, text, a shared file with its signed link, or a GIPHY GIF link),
  `captions`, `adapters`, `admitted:<pid>`, `seen:<pid>`, `removed:<pid>`.
- Per-socket attachment holds the person (name, role, admitted, mic/cam, hand, track metadata).
- Internal routes (Worker only): `/halt` (cap), `/allowed?pid=` (media proxy and file upload check), `/file`
  (post a stored chat file as a message, Dec 10), `/status`
  (`src/worker/room.ts:103`).
- Messages: client switch at `src/worker/room.ts:354`; host-only actions from `case "admit"` (line 426)
  to `case "end"` (line 518). Roles come only from signed tokens forwarded by the Worker.
- Usage reports (`stats`) are clamped and flushed to D1 once a minute by `alarm()` (line 599).
