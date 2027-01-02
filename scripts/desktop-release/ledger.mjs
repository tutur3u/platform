// Offline SQLite model. The harness must pass only the relevant method to each caller.
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
const hash = /^[0-9a-f]{64}$/u;
export function ledger(file, clock) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS issued(challenge TEXT PRIMARY KEY,receipt TEXT UNIQUE NOT NULL,start INTEGER NOT NULL,end INTEGER NOT NULL,spent INTEGER);`);
  return {
    close: () => db.close(),
    issue(challenge, receipt, start, end) {
      assert.match(challenge, hash);
      assert.match(receipt, hash);
      assert.ok(
        [start, end].every(Number.isSafeInteger) &&
          start < end &&
          end - start <= 300000
      );
      return (
        db
          .prepare(
            'INSERT INTO issued VALUES(?,?,?,?,NULL) ON CONFLICT DO NOTHING'
          )
          .run(challenge, receipt, start, end).changes === 1
      );
    },
    consume(challenge, end, receipt) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const now = clock();
        assert.ok(Number.isSafeInteger(now));
        const changed = db
          .prepare(
            'UPDATE issued SET spent=? WHERE challenge=? AND receipt=? AND end=? AND start<=? AND end>? AND spent IS NULL'
          )
          .run(now, challenge, receipt, end, now, now).changes;
        db.exec('COMMIT');
        return changed === 1;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
