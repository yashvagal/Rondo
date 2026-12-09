# Recording retention (live)

Same cron as the cap: `expireRecordings` (`src/worker/index.ts:282`) deletes up to 50 expired recordings
per run (R2 pieces, transcript, D1 rows). The R2 lifecycle rule (35 days) is the backstop. Hosts can also
delete a recording from the home page (two taps).
