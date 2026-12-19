-- Swap Google Meet for Rondo automatically on new invites an admin organizes (see autoSwap in src/worker/gswap.ts).
-- One row per connected calendar: on, and since when (only invites created after this are touched).
CREATE TABLE IF NOT EXISTS auto_swap (
  owner_email TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  since INTEGER NOT NULL,
  last_run_at INTEGER,
  last_swapped INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

-- Events already swapped automatically, so an invite is never swapped twice (adding Meet back by hand sticks).
CREATE TABLE IF NOT EXISTS auto_swapped (
  owner_email TEXT NOT NULL,
  event_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (owner_email, event_id)
);
