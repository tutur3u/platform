import type { Database } from 'bun:sqlite';
import type { VersionContext } from './history-types';

type ContextRow = [number, string, string, string | null, string | null, string | null, string | null, number | null, number | null];
const INSERT = 'INSERT OR REPLACE INTO version_context VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';

/** The trigger sees context only within the synchronous transaction that owns the write. */
export function withVersionContext<T>(db: Database, context: VersionContext, action: () => T): T {
  return db.transaction(() => {
    const previous = db.query('SELECT * FROM version_context WHERE id = 1').values()[0] as ContextRow | undefined;
    db.query(INSERT).run(
      1, context.actor, context.kind, context.rawId ?? null, context.lens ? JSON.stringify(context.lens) : null,
      context.model ?? null, context.fields ? JSON.stringify(context.fields) : null, context.score ?? null,
      context.baseVersion ?? null,
    );
    try {
      return action();
    } finally {
      if (previous) db.query(INSERT).run(...previous);
      else db.run('DELETE FROM version_context WHERE id = 1');
    }
  })();
}
