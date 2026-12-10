# Recording retention (live)

Same cron as the cap: `expireRecordings` (`src/worker/index.ts:636`) deletes up to 50 expired recordings
per run (R2 pieces, transcript, D1 rows). Chat files expire in the same run (`expireFiles`, `src/worker/files.ts`).
The R2 lifecycle rule (35 days) is the backstop. Hosts can also delete a recording or a shared file from the
home page (two taps).
