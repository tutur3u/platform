import assert from 'node:assert/strict';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { DATABASE_MISSING, startEngine } from '../src/main/lumen/engine.ts';
import { isOlder, REAL_ENGINE } from './lumen-help.ts';
import { aHome, aTakeover, PROJECT, sha } from './takeover-help.ts';

type Sign = [name: string, text: string, says: 'Lumen' | 'app' | 'nobody'];
/**
 * Who says that a used folder has lost its database. Lumen goes by names of its
 * own, and this app must know them: where Lumen would begin anew without a word,
 * the app asks first. Each name lies alone in a folder without a database.
 */
const SIGNS: Sign[] = [
  ['session-token', 'x', 'Lumen'],
  ['key-generations.json', '{}', 'Lumen'],
  ['lumen.db-wal', 'x', 'Lumen'],
  [`projects/${PROJECT}/raw/one`, 'x', 'Lumen'],
  [`raw/${sha('one')}`, 'x', 'Lumen'],
  ['backups/one.db', 'x', 'Lumen'],
  ['uploads/one.zip', 'x', 'Lumen'],
  ['voice/one.kept', 'x', 'Lumen'],
  ['voice/one.sound', 'x', 'Lumen'],
  // Lumen doesn't count these.
  ['logs.db', '', 'app'],
  ['raw/one', 'x', 'app'],
  ['something-new', 'x', 'app'],
  // A first start can end before it has a database.
  ['lumen.db', '', 'nobody'],
  ['lumen.db-wal', '', 'nobody'],
  ['sample-packs/one.zip', 'x', 'nobody'],
  ['.DS_Store', 'x', 'nobody'],
];

/** The app brings data from the separate Lumen only on a Mac. */
const isHere = process.platform === 'darwin' && REAL_ENGINE;
const withReal = {
  skip: isHere ? false : 'No Mac, or LUMEN_ENGINE names no program',
  timeout: 900_000,
};

test(
  'real engine: it and the app agree on when a database is lost',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    if (isOlder(program, '0.7.1'))
      return t.skip('This Lumen does not notice a lost database');
    for (const [name, text, says] of SIGNS) {
      const what = `${name}, ${text.length} bytes`;
      const { run, asked, answer, folder } = aTakeover(aHome(t));
      const data = join(folder, 'data');
      const path = join(data, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);

      answer.button = 0;
      assert.equal(await run(), says === 'app' ? 'lost' : null, what);
      assert.equal(asked.length, says === 'app' ? 1 : 0, what);

      const engine = await startEngine({ folder, program, keychain: false });
      try {
        const isOpen = await engine.ready.then(
          () => true,
          () => false
        );
        assert.equal(isOpen, says !== 'Lumen', what);
        const database = join(data, 'lumen.db');
        if (isOpen) assert.ok(statSync(database).size > 0, what);
        else {
          assert.equal(await engine.gone, DATABASE_MISSING, what);
          assert.equal(existsSync(database), false, what);
        }
      } finally {
        await engine.stop();
      }
    }
  }
);
