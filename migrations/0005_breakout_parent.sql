-- Breakout rooms are ordinary 'named' rooms (the kind CHECK in 0001 can't be altered in SQLite)
-- with parent set to the main room's code. The host's room list hides rows that have a parent.
ALTER TABLE rooms ADD COLUMN parent TEXT;
