/**
 * Single pieces of information about a record: since when they are true, when Lumen learned them and
 * where from. Only new tables, so nothing stored before changes. Nothing is filled in either: a fact
 * exists once someone adds or accepts one.
 */
export const FACTS_MIGRATION = `
  CREATE TABLE facts (
    id TEXT PRIMARY KEY,
    record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    field TEXT,
    label TEXT NOT NULL,
    value TEXT NOT NULL,
    true_from TEXT,
    true_until TEXT,
    learned_at INTEGER NOT NULL,
    checked_at INTEGER,
    state TEXT NOT NULL CHECK (state IN ('suggested', 'current', 'past', 'refused', 'declined')),
    replaces TEXT,
    beside TEXT NOT NULL DEFAULT '[]',
    actor TEXT NOT NULL CHECK (actor IN ('user', 'model', 'import', 'system')),
    model TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX facts_by_record ON facts (record_id, state);
  CREATE UNIQUE INDEX facts_one_per_field ON facts (record_id, field) WHERE state = 'current' AND field IS NOT NULL;
  CREATE TABLE fact_sources (
    id INTEGER PRIMARY KEY,
    fact_id TEXT NOT NULL REFERENCES facts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('person', 'import', 'file', 'chat', 'record', 'model')),
    ref TEXT,
    version_id INTEGER,
    quote TEXT,
    stance TEXT NOT NULL DEFAULT 'supports' CHECK (stance IN ('supports', 'contradicts')),
    added_at INTEGER NOT NULL
  );
  CREATE INDEX fact_sources_by_fact ON fact_sources (fact_id);
  CREATE INDEX fact_sources_by_ref ON fact_sources (ref);
`;
