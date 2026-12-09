# Room Durable Object (live)

`src/worker/room.ts`, class `Room`, one per room code (`idFromName(code)`), SQLite-backed, WebSocket
hibernation. Tags: `person`, `adapter`, `tap`.

- Storage keys: `meta` (title, waiting, locked, recording, transcript, endedAt), `chat` (last 200),
  `captions`, `adapters`, `admitted:<pid>`, `seen:<pid>`, `removed:<pid>`.
- Per-socket attachment holds the person (name, role, admitted, mic/cam, hand, track metadata).
- Internal routes (Worker only): `/halt` (cap), `/allowed?pid=` (media proxy check), `/status`
  (`src/worker/room.ts:89`).
- Messages: client switch at `src/worker/room.ts:319`; host-only actions from `case "admit"` (line 390)
  to `case "end"` (line 482). Roles come only from signed tokens forwarded by the Worker.
- Usage reports (`stats`) are clamped and flushed to D1 once a minute by `alarm()` (line 541).
