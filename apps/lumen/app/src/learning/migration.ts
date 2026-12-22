/**
 * Direct relationships between records, and the learning items proposed from chat turns.
 *
 * `record_relationships` holds links the user made without a relation field. Rows keep a
 * stable id and are never deleted: removing one sets `status = 'removed'`, so undo restores
 * the same row. Records are soft-deleted, so a relationship to a deleted record is hidden
 * by joins and returns when the record is restored.
 *
 * Applied receipts keep their turn id until thread deletion or retention. Replacing
 * a question clears the message and leaves only an undo target outside chat history.
 */
export const LEARNING_MIGRATION = `
  CREATE TABLE record_relationships (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES records(id),
    target_id TEXT NOT NULL REFERENCES records(id),
    label TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL,
    origin_ref TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK (source_id != target_id)
  );
  CREATE INDEX record_relationships_by_source ON record_relationships (source_id, status);
  CREATE INDEX record_relationships_by_target ON record_relationships (target_id, status);
  CREATE TABLE learning_items (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    turn_id TEXT NOT NULL REFERENCES chat_turns(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    payload TEXT NOT NULL,
    origin TEXT NOT NULL,
    status TEXT NOT NULL,
    result TEXT,
    auto_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (turn_id, kind, key)
  );
  CREATE INDEX learning_items_by_status ON learning_items (status, created_at);
`;

export const CONSENT_MIGRATION = `
ALTER TABLE chat_turns ADD COLUMN learning_mode TEXT NOT NULL DEFAULT 'off'
    CHECK (learning_mode IN ('off', 'review', 'auto'));
  ALTER TABLE chat_turns ADD COLUMN receipt_for TEXT;
`;
