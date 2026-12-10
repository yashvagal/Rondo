-- Files shared in a call's chat (see src/worker/files.ts). The file itself is in R2 at files/<room_code>/<id>.
-- Kept REC_RETENTION_DAYS (30) like recordings, and counted toward the same storage cap.

CREATE TABLE IF NOT EXISTS chat_files (
  id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  uploader_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS chat_files_room ON chat_files (room_code, created_at);
CREATE INDEX IF NOT EXISTS chat_files_expiry ON chat_files (expires_at);
