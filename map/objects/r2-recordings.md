# R2 `rondo-recordings` (live)

- `rec/<recId>/<pid>/<seq 6 digits>`: 10-second MediaRecorder pieces of one person's microphone
  (`audio/webm` usually). Joined in order on download (`src/worker/index.ts:582`).
- `files/<room>/<id>`: files shared in call chat (`src/worker/files.ts`), content type picked by the server from
  the extension, served only through signed links (24 h in the call, 1 h from the host list), media inline and
  everything else as a download, with `sandbox` CSP and nosniff. Same 30-day retention and shared storage cap.
- `transcripts/<room>/<id>.txt`: caption lines saved when a captioned call ends (`src/worker/room.ts:1194`). Searched from the home page by `GET /api/host/recordings/search?q=` (the host's 60 newest transcripts, read from R2, matched by `searchTranscript` in `src/shared/transcriptSearch.ts`).
- Retention: app deletes after `REC_RETENTION_DAYS` (30) via cron; bucket lifecycle rule
  `rondo-retention-35d` deletes anything older than 35 days as a backstop (set in Cloudflare, not code).
- Cap: recordings and chat files together are refused past `REC_MAX_GB` (8 GB; R2 free storage is 10 GB), `storageUsed` in `src/worker/files.ts`.
