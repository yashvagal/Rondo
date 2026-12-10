# Provenance

Where each part of Rondo came from. Checked Dec 9, 2026.

| Part | Origin | License |
|---|---|---|
| Worker, Durable Object, client UI, usage cap, tokens, recording, captions tap | Written for Rondo from its own spec | StudiUp, LLC |
| `src/client/media/noise.ts` | Adapted from `app/utils/noiseSuppression.ts` in cloudflare/orange (Cloudflare Meet) at commit `ed9d95f1cce9d6f537bfa4dd3d18e4fc0a952267`, which adapted it from Jitsi Meet | Apache 2.0 (notice kept) |
| `public/vendor/noise/noise-suppressor-worklet.esm.js` (fetched at build) | cloudflare/orange `public/noise/` at the same commit, sha256 `2a686bb194562c56b58a57da1a8d990390cf0befece9766f10646f72a8473ec4`; RNNoise compiled to WebAssembly | Apache 2.0 (Jitsi build), BSD-3-Clause (RNNoise) |
| `public/vendor/mediapipe/selfie_segmenter.tflite` (fetched at build) | Google MediaPipe selfie segmenter float16 v1, sha256 `191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b` | Apache 2.0 |
| `partytracks` 0.0.56 | npm, Cloudflare (cloudflare/partykit) | ISC |
| `@mediapipe/tasks-vision` 0.10.21 | npm, Google | Apache 2.0 |
| `lucide-react` 0.468.0 | npm | ISC |
| `ical.js` 2.2.1 | npm, Mozilla (kewisch/ical.js), no dependencies or install scripts, used unmodified | MPL 2.0 |
| `src/worker/calendar.ts` | Written for Rondo (calendar feed, encryption, CalendarFeed Durable Object) | StudiUp, LLC |
| `react`, `react-dom` 18.3.1, `rxjs` 7 | npm | MIT, Apache 2.0 (rxjs) |

## Starter code review (rights check)

cloudflare/orange (now named "Cloudflare Meet") was vetted as the starter: Apache 2.0, no separately
licensed folders, a demo app for Cloudflare Realtime. Rondo does not fork it. Its stack is older
(Remix 2.11, Wrangler 3, TensorFlow.js) and its media proxy forwards every request header and accepts
any caller, which would let anyone spend the Realtime allowance. Rondo was written fresh on the same
building block (partytracks) with its own gated proxy, and reuses only the noise suppression piece
above. Cloudflare Meet's name, logo, icons, copy and design are not used. Details: replica/rights.md.
