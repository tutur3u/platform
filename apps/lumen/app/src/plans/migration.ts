/** One current attempt per turn. Regeneration and chat retention also remove its preview. */
export const PLAN_MIGRATION = `
  CREATE TABLE chat_plans (
    turn_id TEXT PRIMARY KEY REFERENCES chat_turns(id) ON DELETE CASCADE,
    thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    id TEXT NOT NULL UNIQUE,
    fingerprint TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX chat_plans_thread ON chat_plans(thread_id);
`;
