# R2 `rondo-recordings` (live)

- `rec/<recId>/<pid>/<seq 6 digits>`: 10-second MediaRecorder pieces of one person's microphone
  (`audio/webm` usually). Joined in order on download (`src/worker/index.ts:210`).
- `transcripts/<room>/<id>.txt`: caption lines saved when a captioned call ends (`src/worker/room.ts:682`).
- Retention: app deletes after `REC_RETENTION_DAYS` (30) via cron; bucket lifecycle rule
  `rondo-retention-35d` deletes anything older than 35 days as a backstop (set in Cloudflare, not code).
- Cap: uploads refused past `REC_MAX_GB` (8 GB; R2 free storage is 10 GB).
