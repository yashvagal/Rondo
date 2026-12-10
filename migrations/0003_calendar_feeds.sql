-- Calendar feeds: a host's private iCal address, encrypted (see calendar.ts). Only the host name is kept in
-- the clear so the page can say which calendar is connected. Events themselves are never stored.

CREATE TABLE IF NOT EXISTS calendar_feeds (
  owner_email TEXT PRIMARY KEY,
  url_sealed TEXT NOT NULL,
  url_host TEXT NOT NULL,
  last_ok_at INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL
);

-- Small key/value facts, e.g. when Calla's webhook last reached Rondo with a valid signature.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
