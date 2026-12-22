export const AUDIT_MIGRATION = `
  CREATE TABLE audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    entity TEXT,
    before_ref TEXT,
    after_ref TEXT,
    outcome TEXT NOT NULL,
    previous_hash TEXT NOT NULL,
    hash TEXT NOT NULL
  );
  CREATE INDEX audit_events_time ON audit_events (ts);
  CREATE TABLE audit_checkpoints (
    id INTEGER PRIMARY KEY,
    ts INTEGER NOT NULL,
    hash TEXT NOT NULL,
    public_key TEXT NOT NULL,
    signature TEXT NOT NULL
  );
  CREATE TABLE insight_daily (
    day TEXT PRIMARY KEY,
    ts INTEGER NOT NULL,
    raw_bytes INTEGER NOT NULL,
    record_bytes INTEGER NOT NULL,
    version_bytes INTEGER NOT NULL,
    embedding_bytes INTEGER NOT NULL,
    media_bytes INTEGER NOT NULL,
    links INTEGER NOT NULL,
    records INTEGER NOT NULL,
    review INTEGER NOT NULL,
    requests INTEGER NOT NULL,
    cost_usd REAL
  );
`;
