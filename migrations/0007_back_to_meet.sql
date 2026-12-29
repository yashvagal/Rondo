-- Yash, Dec 29, 2026: "change all the Rondo links on the calendars back to Google Meet for now".
-- Turn the automatic Meet-to-Rondo swap off on every connected calendar (a calendar without a row would
-- otherwise start swapping again), and ask the cron to put Google Meet back on upcoming invites that point at
-- Rondo (restoreMeetJob in src/worker/index.ts). Turning the swap back on later is the switch on the home page.
INSERT INTO auto_swap (owner_email, enabled, since)
SELECT owner_email, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM calendar_feeds WHERE 1
ON CONFLICT(owner_email) DO UPDATE SET enabled = 0;

INSERT INTO settings (key, value, updated_at) VALUES ('meet_restore', 'pending', CAST(strftime('%s', 'now') AS INTEGER) * 1000)
ON CONFLICT(key) DO UPDATE SET value = 'pending', updated_at = excluded.updated_at;
