-- Calla bookings sent to Rondo by Calla's webhook, so the host home shows what's coming up with a one-tap
-- Rondo room. Only what the list needs: no attendee emails, no notes. Rows are removed 2 days after the end.

CREATE TABLE IF NOT EXISTS calla_bookings (
  uid TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  organizer_email TEXT NOT NULL,
  attendees TEXT NOT NULL DEFAULT '[]',
  location TEXT,
  join_url TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS calla_bookings_upcoming ON calla_bookings (organizer_email, start_at);
CREATE INDEX IF NOT EXISTS calla_bookings_code ON calla_bookings (code);
CREATE INDEX IF NOT EXISTS calla_bookings_end ON calla_bookings (end_at);
