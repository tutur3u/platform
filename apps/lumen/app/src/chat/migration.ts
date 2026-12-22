export const CHAT_MIGRATION = `
  CREATE TABLE chat_threads (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    provider TEXT,
    model TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE chat_turns (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    sources TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    usage TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (thread_id, seq)
  );
`;
