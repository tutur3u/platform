/** Studio is local to this database. Never materialize a second copy of a note or prompt. */
export const STUDIO_MIGRATION = `
  CREATE TABLE studio_entries (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('memory','skill')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    origin TEXT NOT NULL DEFAULT 'user' CHECK (origin = 'user'),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE studio_controls (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    revision TEXT NOT NULL,
    duplicates INTEGER NOT NULL DEFAULT 0,
    completeness INTEGER NOT NULL DEFAULT 0,
    dreaming INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO studio_controls(singleton, revision) VALUES (1, lower(hex(randomblob(16))));

  CREATE TABLE studio_chats (
    thread_id TEXT PRIMARY KEY REFERENCES chat_threads(id) ON DELETE CASCADE,
    revision TEXT NOT NULL
  );
  CREATE TABLE studio_selections (
    thread_id TEXT NOT NULL REFERENCES studio_chats(thread_id) ON DELETE CASCADE,
    entry_id TEXT NOT NULL REFERENCES studio_entries(id) ON DELETE CASCADE,
    PRIMARY KEY(thread_id, entry_id)
  );
  CREATE INDEX studio_selected_entry ON studio_selections(entry_id);

  CREATE TRIGGER studio_revoke_edit AFTER UPDATE ON studio_entries BEGIN
    DELETE FROM studio_selections WHERE entry_id = NEW.id;
  END;
  CREATE TRIGGER studio_revoke_scope AFTER UPDATE OF scope ON chat_threads
  WHEN OLD.scope IS NOT NEW.scope BEGIN
    DELETE FROM studio_selections WHERE thread_id = NEW.id;
    INSERT INTO studio_chats(thread_id, revision) VALUES (NEW.id, lower(hex(randomblob(16))))
      ON CONFLICT(thread_id) DO UPDATE SET revision = excluded.revision;
  END;
`;

// The original constant 'user' cannot distinguish UI and MCP writes. Alter the
// columns in place so the edit trigger and selection cascades don't fire.
export const STUDIO_ORIGIN_MIGRATION = `
  ALTER TABLE studio_entries DROP COLUMN origin;
  ALTER TABLE studio_entries ADD COLUMN origin TEXT NOT NULL DEFAULT 'unknown'
    CHECK (origin IN ('unknown', 'user', 'mcp'));
  ALTER TABLE studio_entries ADD COLUMN edited_by TEXT CHECK (edited_by IN ('user', 'mcp'));
`;
