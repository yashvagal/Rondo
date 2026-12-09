# Media and the Realtime proxy (live)

- Browsers use partytracks against `/pt/*` (`src/worker/proxy.ts:25`), never Realtime directly.
- Gate: host/member token in `X-Rondo-Token`; `sessions/new` also asks the Room DO `/allowed` and sets
  an HMAC cookie tying the session to that person; other calls need the cookie (`src/worker/proxy.ts:55`).
- Only session endpoints pass (`SESSION_PATH`, line 12). Request headers are rebuilt, so cookies and
  Access tokens never reach Cloudflare's API.
- Cameras send three simulcast layers (`src/client/room/useCall.ts`); tiles pull `h`, `m` or `l` by size
  (`src/client/pages/Call.tsx`, `ridFor`). Audio is pulled once per person (`src/client/components/AudioOut.tsx`).
- Blur (MediaPipe) and noise suppression (RNNoise) run in the browser (`src/client/media/`).
