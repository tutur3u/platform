export const RAW_MIGRATION = `
  CREATE TABLE raw_blobs (
    hash TEXT PRIMARY KEY,
    bytes INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE raw_inputs (
    id TEXT PRIMARY KEY,
    collection_id TEXT NOT NULL REFERENCES collections(id),
    hash TEXT NOT NULL REFERENCES raw_blobs(hash),
    kind TEXT NOT NULL,
    mime TEXT NOT NULL,
    title TEXT NOT NULL,
    origin TEXT NOT NULL,
    ts INTEGER NOT NULL,
    lens TEXT NOT NULL,
    synthetic INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX raw_inputs_collection ON raw_inputs (collection_id, ts DESC);
  CREATE INDEX raw_inputs_hash ON raw_inputs (hash);
  CREATE TABLE raw_extracts (
    raw_id TEXT PRIMARY KEY REFERENCES raw_inputs(id) ON DELETE CASCADE,
    text TEXT,
    error TEXT,
    recorded_at INTEGER NOT NULL
  );
  CREATE TABLE raw_reviews (
    id TEXT PRIMARY KEY,
    raw_id TEXT NOT NULL REFERENCES raw_inputs(id) ON DELETE CASCADE,
    record_id TEXT,
    state TEXT NOT NULL DEFAULT 'review',
    data TEXT NOT NULL,
    fields TEXT NOT NULL,
    lens TEXT NOT NULL,
    score REAL NOT NULL,
    model TEXT,
    usage TEXT,
    base_version INTEGER,
    ts INTEGER NOT NULL
  );
  CREATE INDEX raw_reviews_by_input ON raw_reviews (raw_id, ts DESC);
  CREATE TABLE data_lenses (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    body TEXT NOT NULL
  );
  CREATE TABLE data_collection_lenses (
    collection_id TEXT PRIMARY KEY REFERENCES collections(id),
    lens_id TEXT NOT NULL
  );
`;
