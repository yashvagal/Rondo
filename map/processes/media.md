# Media and the Realtime proxy (live)

- Browsers use partytracks against `/pt/*` (`src/worker/proxy.ts:25`), never Realtime directly.
- Gate: host/member token in `X-Rondo-Token`; `sessions/new` also asks the Room DO `/allowed` and sets
  an HMAC cookie tying the session to that person; other calls need the cookie (`src/worker/proxy.ts:55`).
- Only session endpoints pass (`SESSION_PATH`, line 12). Request headers are rebuilt, so cookies and
  Access tokens never reach Cloudflare's API.
- Cameras send three simulcast layers (`src/client/room/useCall.ts`); tiles pull `h`, `m` or `l` by size
  (`src/client/pages/Call.tsx`, `ridFor`); Data saver forces `l` for camera tiles, screens stay sharp. Audio is pulled
  once per person (`src/client/components/AudioOut.tsx`).
- Blur (MediaPipe) and noise suppression (RNNoise) run in the browser (`src/client/media/`).
- Side panel (Dec 10): one card with Chat, People and Settings tabs (`src/client/pages/CallPanels.tsx`). Personal
  settings live only in the browser's localStorage (`src/client/media/callPrefs.ts`: `rondo-mirror`, `rondo-dataSaver`,
  `rondo-soundKnock`, `rondo-soundChat`); nothing goes to the server. Host meeting toggles in Settings send the same
  `waiting`, `lock` and `muteAll` socket messages as the More menu.
- Sounds (knock, chat tick, speaker test) are WAVs built in code (`src/client/media/chime.ts`) and follow the chosen speaker.
- Shortcuts: Ctrl/Cmd+D mic, Ctrl/Cmd+E camera, Ctrl/Cmd+Shift+H hand, Ctrl/Cmd+Shift+C chat, Esc closes (`Call.tsx`).
