-- The first back-to-Meet run (0007) marked itself "done"; Yash wants calendars kept on Google Meet for now, so the
-- job runs every cron until the Rondo swap is turned back on (restoreMeetJob, stopKeepingMeet).
UPDATE settings SET value = 'on', updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000 WHERE key = 'meet_restore' AND value LIKE 'done%';
