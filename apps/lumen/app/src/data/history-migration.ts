const NOW = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";

export const HISTORY_MIGRATION = `
  CREATE TABLE record_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id TEXT NOT NULL,
    collection_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    data TEXT NOT NULL,
    deleted INTEGER NOT NULL,
    actor TEXT NOT NULL,
    kind TEXT NOT NULL,
    raw_id TEXT,
    lens TEXT,
    model TEXT,
    fields TEXT,
    score REAL,
    base_version INTEGER
  );
  CREATE INDEX record_versions_record ON record_versions (record_id, ts DESC, id DESC);
  CREATE INDEX record_versions_collection ON record_versions (collection_id, ts);
  CREATE TABLE version_context (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    actor TEXT NOT NULL,
    kind TEXT NOT NULL,
    raw_id TEXT,
    lens TEXT,
    model TEXT,
    fields TEXT,
    score REAL,
    base_version INTEGER
  );
  CREATE TABLE collection_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    collection_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    name TEXT NOT NULL,
    fields TEXT NOT NULL,
    kind TEXT NOT NULL,
    deleted INTEGER NOT NULL
  );
  CREATE INDEX collection_versions_collection ON collection_versions (collection_id, ts DESC, id DESC);
  CREATE TABLE link_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    field TEXT NOT NULL,
    label TEXT NOT NULL,
    ts INTEGER NOT NULL,
    active INTEGER NOT NULL
  );
  CREATE INDEX link_versions_source ON link_versions (source_id, ts, field, label);
  CREATE INDEX link_versions_target ON link_versions (target_id, ts, field, label);
  CREATE INDEX link_versions_time ON link_versions (ts);

  INSERT INTO meta (key, value) VALUES ('history.start', ${NOW});
  INSERT INTO record_versions (record_id, collection_id, ts, data, deleted, actor, kind)
    SELECT id, collection_id, ${NOW}, data, deleted, 'system', 'baseline' FROM records;
  INSERT INTO collection_versions (collection_id, ts, name, fields, kind, deleted)
    SELECT id, ${NOW}, name, fields, kind, deleted FROM collections;
  INSERT INTO link_versions (source_id, target_id, field, label, ts, active)
    SELECT source_id, target_id, field, label, ${NOW}, 1 FROM links WHERE target_id IS NOT NULL;

  ${recordTrigger('INSERT', 'insert')}
  ${recordTrigger('UPDATE', 'update')}
  ${collectionTrigger('INSERT', 'insert')}
  ${collectionTrigger('UPDATE', 'update')}

  CREATE TRIGGER history_link_insert AFTER INSERT ON links WHEN NEW.target_id IS NOT NULL
  BEGIN
    INSERT INTO link_versions (source_id, target_id, field, label, ts, active)
      VALUES (NEW.source_id, NEW.target_id, NEW.field, NEW.label, ${NOW}, 1);
  END;
  CREATE TRIGGER history_link_delete AFTER DELETE ON links WHEN OLD.target_id IS NOT NULL
  BEGIN
    INSERT INTO link_versions (source_id, target_id, field, label, ts, active)
      VALUES (OLD.source_id, OLD.target_id, OLD.field, OLD.label, ${NOW}, 0);
  END;
  CREATE TRIGGER history_link_update AFTER UPDATE OF target_id ON links WHEN OLD.target_id IS NOT NEW.target_id
  BEGIN
    INSERT INTO link_versions (source_id, target_id, field, label, ts, active)
      SELECT OLD.source_id, OLD.target_id, OLD.field, OLD.label, ${NOW}, 0 WHERE OLD.target_id IS NOT NULL;
    INSERT INTO link_versions (source_id, target_id, field, label, ts, active)
      SELECT NEW.source_id, NEW.target_id, NEW.field, NEW.label, ${NOW}, 1 WHERE NEW.target_id IS NOT NULL;
  END;
`;

function recordTrigger(event: 'INSERT' | 'UPDATE', suffix: string) {
  const when = event === 'UPDATE' ? ' WHEN NEW.data IS NOT OLD.data OR NEW.deleted IS NOT OLD.deleted OR EXISTS (SELECT 1 FROM version_context)' : '';
  return `
    CREATE TRIGGER history_record_${suffix} AFTER ${event} ON records${when}
    BEGIN
      INSERT INTO record_versions
        (record_id, collection_id, ts, data, deleted, actor, kind, raw_id, lens, model, fields, score, base_version)
        SELECT NEW.id, NEW.collection_id, ${NOW}, NEW.data, NEW.deleted,
          coalesce(c.actor, 'user'), coalesce(c.kind, CASE WHEN NEW.deleted THEN 'delete' ELSE 'edit' END),
          coalesce(c.raw_id, v.raw_id), coalesce(c.lens, v.lens), c.model, c.fields, c.score, c.base_version
        FROM (SELECT 1) stub
          LEFT JOIN version_context c ON c.id = 1
          LEFT JOIN record_versions v ON v.id = (SELECT id FROM record_versions WHERE record_id = NEW.id ORDER BY id DESC LIMIT 1);
    END;
  `;
}

function collectionTrigger(event: 'INSERT' | 'UPDATE', suffix: string) {
  const when = event === 'UPDATE' ? ' WHEN NEW.name IS NOT OLD.name OR NEW.fields IS NOT OLD.fields OR NEW.deleted IS NOT OLD.deleted' : '';
  return `
    CREATE TRIGGER history_collection_${suffix} AFTER ${event} ON collections${when}
    BEGIN
      INSERT INTO collection_versions (collection_id, ts, name, fields, kind, deleted)
        VALUES (NEW.id, ${NOW}, NEW.name, NEW.fields, NEW.kind, NEW.deleted);
    END;
  `;
}
