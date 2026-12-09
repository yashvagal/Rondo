-- Rondo: rooms, usage cap, recordings. Room state while a call runs lives in the Room Durable Object.

CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('instant', 'named', 'calla')),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  active INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS rooms_recent ON rooms (archived, last_used_at DESC);
CREATE INDEX IF NOT EXISTS rooms_active ON rooms (active);

CREATE TABLE IF NOT EXISTS usage_daily (
  day TEXT PRIMARY KEY,
  est_bytes INTEGER NOT NULL DEFAULT 0,
  actual_bytes INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cap_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  state TEXT NOT NULL CHECK (state IN ('ok', 'warn', 'stop_new', 'halt')),
  month TEXT NOT NULL,
  est_bytes INTEGER NOT NULL DEFAULT 0,
  actual_bytes INTEGER,
  updated_at INTEGER NOT NULL,
  reported_at INTEGER,
  reported_state TEXT
);

CREATE TABLE IF NOT EXISTS recordings (
  id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  title TEXT NOT NULL,
  started_by TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  expires_at INTEGER NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  transcript_key TEXT
);
CREATE INDEX IF NOT EXISTS recordings_room ON recordings (room_code, started_at DESC);
CREATE INDEX IF NOT EXISTS recordings_expiry ON recordings (expires_at);

CREATE TABLE IF NOT EXISTS recording_tracks (
  rec_id TEXT NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
  pid TEXT NOT NULL,
  name TEXT NOT NULL,
  parts INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  mime TEXT NOT NULL DEFAULT 'audio/webm',
  PRIMARY KEY (rec_id, pid)
);
