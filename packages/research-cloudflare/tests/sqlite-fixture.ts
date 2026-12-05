import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

const migrations = new URL('../migrations/', import.meta.url);

export function sqliteFixture(migration?: 'control' | 'project') {
  const sqlite = new DatabaseSync(':memory:');
  if (migration) {
    const directory = new URL(`${migration}/`, migrations);
    for (const file of readdirSync(directory).sort()) {
      sqlite.exec(readFileSync(new URL(file, directory), 'utf8'));
    }
  }

  function prepare(query: string, values: SQLInputValue[] = []) {
    return {
      bind: (...bindings: SQLInputValue[]) => prepare(query, bindings),
      async first() {
        return sqlite.prepare(query).get(...values) ?? null;
      },
      async run() {
        return sqlite.prepare(query).run(...values);
      },
      async all() {
        return { results: sqlite.prepare(query).all(...values) };
      },
      results() {
        return { results: sqlite.prepare(query).all(...values) };
      },
    };
  }

  const binding = {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      sqlite.exec('BEGIN');
      try {
        const result = statements.map((statement) => statement.results());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;

  return { sqlite, binding };
}
