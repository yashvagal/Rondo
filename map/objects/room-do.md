# Room Durable Object (live)

`src/worker/room.ts`, class `Room`, one per room code (`idFromName(code)`), SQLite-backed, WebSocket
hibernation. Tags: `person`, `adapter`, `tap`.

- Storage keys: `meta` (title, waiting, locked, recording, transcript, endedAt, and since Dec 18 `allow`, `spotlight`, `cohosts`), `chat` (last 200, text, a shared file with its signed link, or a GIPHY GIF link),
  `captions`, `adapters`, `ink` (drawings on the current shared screen, Dec 18), `activity` (polls, questions and the
  timer, Dec 19; cleared when the call ends), `admitted:<pid>`, `seen:<pid>`, `removed:<pid>`.
- Per-socket attachment holds the person (name, role, admitted, mic/cam, hand, track metadata).
- Internal routes (Worker only): `/halt` (cap), `/allowed?pid=` (media proxy and file upload check), `/file`
  (post a stored chat file as a message, Dec 10), `/status`
  (`src/worker/room.ts:144`).
- Messages: client switch at `src/worker/room.ts:482`; host-only actions from `case "admit"` (line 553)
  to `case "end"` (line 710). Roles come from signed tokens forwarded by the Worker, plus co-hosts a host named
  (`meta.cohosts`).
- Usage reports (`stats`) are clamped and flushed to D1 once a minute by `alarm()` (line 791).
- People list (`people()`, line 295, Dec 16): one entry per person, newest socket wins, closing sockets and
  the one inside `webSocketClose` are skipped (`onGone`, line 736). Before this, people who left stayed on
  screen as frozen tiles and a reconnect could show someone twice.
- A reconnecting socket starts with no tracks; the browser sends its last `tracks` message again after
  each `welcome` (`src/client/room/useRoomSocket.ts`).
- Browser side (Dec 18, `useRoomSocket.ts`): `leave()` closes the socket when the call is over for that
  person (called from `Call.tsx`), so the room drops them at once. A watchdog drops a socket that has heard
  nothing for 60 seconds (the room answers each 25-second ping with `pong`) and connects again.
- The room does not answer a browser-started close handshake (no `ws.close()` in `webSocketClose`); the
  browser's `leave()` and watchdog don't wait for it.
- Drawing on a shared screen (Dec 18): `ink` messages go to `onInk` (line 398). Strokes are checked by
  `src/shared/ink.ts` (`cleanStroke`, 0-1 coordinates, max 300 points, 5 colours, max 400 strokes), kept in
  storage and sent to everyone; the welcome carries them for late joiners. The sharer and hosts always draw;
  others once the sharer turns on "Others can draw" (`ink.open`, sent as `room.ink` in the state). Remove is
  for your own strokes (sharer and hosts any), clear for the sharer and hosts; laser dots are relayed to
  others and never kept. `followShare` (line 388) drops drawings when a different share starts and keeps
  them through a gap (a sharer's reconnect briefly shows no screen).
- Host and people controls (Dec 18): `allow` switches what people who aren't hosts may do (share, chat,
  react, unmute; rules in `src/shared/perms.ts`). The room enforces them: `tracks` drops a screen or mic
  that isn't allowed, `chat`, `react` and `/file` refuse, and switching share or unmute off strips those
  tracks at once and sends `muted` or `stopShare`. Host messages `spotlight` (cleared when that person leaves),
  `askUnmute`, `lowerAll`, `cohost` (pids kept in `meta.cohosts`, so a co-host keeps the role on reconnect;
  they get role "host" plus `cohost: true`, and a `role` message updates their browser), `allow`. `remove`
  refuses hosts. Chat messages with `to` are private: sent and replayed only to the two people. People in
  the lobby can send one `note` (140 characters) that hosts see.
- Activities (Dec 19): `act` messages go to `onActivity`, which runs `applyActivity` in `src/shared/activity.ts`
  (polls with 2-6 options and host close/reopen/delete, questions with upvotes and host "answered", a host timer
  of 10 seconds to 3 hours). Each person gets `activityFor` (vote counts and their own pick, never who voted), in
  `welcome` and in `activity` messages with the server clock (`now`) so every timer ends together.
- Chat extras (Dec 19): a `chat` message may carry `replyTo` (the reply quotes a snippet of a message the
  sender can see; replying to a private message stays private to the same two), `chatReact` toggles one of six
  emoji on a message (`toggleReact` in `src/shared/chatExtras.ts`, sent back as `chatUpdate` only to people who
  can see it), and hosts `pin` one public message for everyone (`meta.pinned`, sent as `room.pinned`).
- Whiteboard (Dec 19): a host sends `board` `{on}`; `meta.board` = `{by, name, open}` (open = everyone may draw,
  on by default) and strokes live in `boardInk`, separate from the shared-screen `ink`. Ink messages with
  `board: true` go to `onBoardInk` (same checks as `onInk`, the opener in the sharer's place). Closing the board
  or ending the call clears it. The stage shows it like a shared screen (`StageItem` kind `board` in
  `src/client/room/layout.ts`); a real screen share wins while both are on.
- Breakout rooms (Dec 19): a host sends `breakout` with `op` open, visit, say or close (`onBreakout`).
  Open takes a plan (`cleanPlan` in `src/shared/breakout.ts`, 2-10 rooms), makes one D1 `rooms` row per room
  (kind `named`, `parent` = main code, so the host list hides them) and sets each new Room DO up through
  `/breakout-init` (`meta.parent`). Everyone assigned gets `breakoutGo` with a seat for that room (hosts a host
  token, others a member token); the client saves it and moves. `say` posts a notice in every room through
  `/breakout-say`; close sends `/breakout-end`, which tells everyone in a room to go back to `meta.parent`.
  While `meta.breakout` is open the main call does not end when it empties.
- Record to this computer (Dec 19): a host sends `localRec` `{on}`; `meta.localRec` = `{pid, name, startedAt}`,
  sent as `room.localRec` (REC mark for everyone) with a notice on start and stop. Only the host who started
  it can stop it, and it clears when that host leaves. The file never reaches Rondo: the host's browser
  records its own tab plus mic (`src/client/media/tabRecorder.ts`) and saves it as a download.
