/**
 * What the autopilot remembers: where data comes from, every file it read, what it did
 * and how the workspace grew. Records stay the only copy of the content itself.
 */
export const MIND_MIGRATION = `
  CREATE TABLE mind_sources (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('folder', 'zip', 'upload')),
    path TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    scanned_at INTEGER,
    error TEXT
  );
  CREATE TABLE mind_files (
    source_id TEXT NOT NULL REFERENCES mind_sources(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime INTEGER NOT NULL,
    text_hash TEXT,
    record_id TEXT,
    state TEXT NOT NULL CHECK (state IN ('done', 'skipped', 'failed', 'missing')),
    reason TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (source_id, path)
  );
  CREATE INDEX mind_files_by_record ON mind_files (record_id);
  CREATE TABLE mind_events (
    id INTEGER PRIMARY KEY,
    ts INTEGER NOT NULL,
    kind TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 1,
    source_id TEXT,
    record_id TEXT,
    other_id TEXT,
    relationship_id TEXT,
    detail TEXT
  );
  CREATE INDEX mind_events_by_kind ON mind_events (kind, id);
  CREATE TABLE mind_days (
    day TEXT PRIMARY KEY,
    records INTEGER NOT NULL,
    links INTEGER NOT NULL,
    score INTEGER NOT NULL
  );
  CREATE TABLE mind_ideas (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    label TEXT NOT NULL,
    reason TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'accepted', 'skipped')),
    created_at INTEGER NOT NULL,
    UNIQUE (source_id, target_id)
  );
`;
