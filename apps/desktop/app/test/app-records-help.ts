import { join } from 'node:path';
import type { TestContext } from 'node:test';
import {
  type RecordPart,
  SHARED_COLUMNS,
} from '../src/main/app-records/part.ts';
import {
  AppRecords,
  type AppRecordsOptions,
} from '../src/main/app-records/records.ts';
import type { Where } from '../src/main/app-records/store.ts';
import { RECORDS } from '../src/main/app-records/tables.ts';
import { NotAllowed } from '../src/main/this-mac/fields.ts';
import { Places } from '../src/main/this-mac/places.ts';
import type { Change, Fields } from '../src/shared/app-records/changes.ts';
import { fakeKeychain, temporary } from './this-mac-help.ts';

/** Made up for these tests: things, and movements that never change. */
export const THINGS: RecordPart = {
  app: 'inventory',
  steps: [
    `CREATE TABLE inventory_things (${SHARED_COLUMNS},
       name TEXT NOT NULL, box TEXT REFERENCES inventory_things (id)) STRICT;
     CREATE TABLE inventory_moves (${SHARED_COLUMNS},
       thing TEXT NOT NULL REFERENCES inventory_things (id),
       amount INTEGER NOT NULL) STRICT;
     CREATE INDEX inventory_moves_thing ON inventory_moves (thing);`,
  ],
  kinds: [
    {
      kind: 'thing',
      table: 'inventory_things',
      may: 'all',
      columns: ['name', 'box'],
      points: { box: 'thing' },
      check(fields, db, id) {
        if (typeof fields.name !== 'string' || !fields.name.trim())
          throw new NotAllowed('name', 'empty');
        const same =
          'SELECT id FROM inventory_things WHERE name = ? AND id <> ? AND deleted_at IS NULL';
        if (db.get(same, fields.name, id))
          throw new NotAllowed('name', 'taken');
        return fields;
      },
      mayRemove(id, db) {
        if (db.get('SELECT id FROM inventory_moves WHERE thing = ?', id))
          throw new NotAllowed('id', 'has movements');
      },
      shown: ({ name }) => ({ name: String(name), text: '' }),
    },
    {
      kind: 'move',
      table: 'inventory_moves',
      may: 'add',
      columns: ['thing', 'amount'],
      points: { thing: 'thing' },
      check: (fields) => ({ ...fields, amount: Number(fields.amount) }),
      out: (row) => ({ ...row, amount: String(row.amount) }),
      shown: () => null,
    },
  ],
  reads: {
    things: {
      fields: [],
      empty: [],
      run: (db) =>
        db
          .all(
            'SELECT name FROM inventory_things WHERE deleted_at IS NULL ORDER BY name'
          )
          .map(({ name }) => name),
    },
    left: {
      fields: ['thing'],
      empty: '0',
      run: (db, { thing }) =>
        db.get(
          'SELECT CAST(coalesce(sum(amount), 0) AS TEXT) AS n FROM inventory_moves WHERE thing = ?',
          String(thing)
        )?.n,
    },
  },
};

/** Files that only the app itself adds, with a key that no page gets. */
export const FILES: RecordPart = {
  app: 'drive',
  steps: [
    `CREATE TABLE drive_files (${SHARED_COLUMNS},
       name TEXT NOT NULL, key TEXT NOT NULL) STRICT;`,
  ],
  kinds: [
    {
      kind: 'file',
      table: 'drive_files',
      may: 'all',
      adds: 'main',
      columns: ['name', 'key'],
      inside: ['key'],
      check(fields, _db, _id, before) {
        if (before && before.key !== fields.key)
          throw new NotAllowed('key', 'stays');
        return fields;
      },
      leaves: ({ name }) => `was ${name}`,
      shown: ({ name }) => ({ name: String(name), text: '' }),
    },
  ],
  reads: {
    names: {
      ...{ fields: [], empty: [] },
      run: (db) =>
        db.all('SELECT name FROM drive_files WHERE deleted_at IS NULL'),
    },
  },
};

export const add = (kind: string, fields: Fields | object): Change =>
  ({ do: 'add', kind, fields }) as Change;
export const thing = (name: string, box: string | null = null) =>
  add('thing', { name, box });

export type Started = ReturnType<typeof start>;

/** The store as one start of the app has it. The folder can be used again. */
export function start(
  t: TestContext,
  { check, ...more }: Partial<AppRecordsOptions> & { check?: () => void } = {},
  folder = temporary(t),
  chain = fakeKeychain(),
  clock = { now: new Date(2026, 11, 30, 9) }
) {
  const root = join(folder, 'This Mac Records');
  const warnings: unknown[] = [];
  const at: { where: Where } = { where: { is: 'mac' } };
  const records = new AppRecords({
    places: (app) => new Places(join(root, app), RECORDS, check),
    keychain: chain.keychain,
    now: () => clock.now,
    refused: async () => null,
    where: () => at.where,
    copyFailed: (error) => warnings.push(error),
    parts: [THINGS, FILES],
    ...more,
  });
  t.after(() => records.close());
  const again = (next: Partial<AppRecordsOptions> = {}) => {
    records.close();
    return start(t, { check, ...more, ...next }, folder, chain, clock);
  };
  const nextDay = (days = 1) => {
    clock.now = new Date(clock.now.getTime() + days * 86_400_000);
  };
  const save = (...changes: Change[]) =>
    records.save('inventory', crypto.randomUUID(), changes);
  const things = () => records.read('inventory', 'things', {});
  return {
    ...{ folder, root, chain, clock, warnings, at, records },
    ...{ again, nextDay, save, things },
  };
}
