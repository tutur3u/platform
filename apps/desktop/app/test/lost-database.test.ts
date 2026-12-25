import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { DATABASE_MISSING, startEngine } from '../src/main/lumen/engine.ts';
import { ENGINE_VERSION } from '../src/main/lumen/engine-version.ts';
import { isOlder, REAL_ENGINE, versionOf } from './lumen-help.ts';
import { aHome, aTakeover, PROJECT, sha } from './takeover-help.ts';

/** Null is a link that leads nowhere. */
type Sign = [
  name: string,
  text: string | null,
  says: 'Lumen' | 'Lumen 0.7.2' | 'app' | 'nobody',
];
/** What a start leaves behind that was ended while it held the folder. */
const leftLock = () =>
  JSON.stringify({
    pid: spawnSync('/usr/bin/true').pid,
    at: Date.now(),
    nonce: 'left',
    alone: true,
  });
/**
 * Who says that a used folder has lost its database. Lumen goes by names of its
 * own, and this app must know them: where Lumen would begin anew without a word,
 * the app asks first. Each name lies alone in a folder without a database. Some
 * are signs for Lumen only since 0.7.2, so the app asks beside an older engine.
 */
const SIGNS: Sign[] = [
  ['session-token', 'x', 'Lumen'],
  ['key-generations.json', '{}', 'Lumen'],
  ['secrets.json', '{}', 'Lumen 0.7.2'],
  ['preferences.json', '{}', 'Lumen 0.7.2'],
  ['audit-signing.pem', 'x', 'Lumen 0.7.2'],
  ['deleted-projects.json', '{}', 'Lumen 0.7.2'],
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
  ['lumen.db', null, 'app'],
  // A first start can end before it has a database.
  ['lumen.db', '', 'nobody'],
  ['lumen.db-wal', '', 'nobody'],
  ['lumen.db-journal', 'x', 'nobody'],
  ['lumen.db-shm', 'x', 'nobody'],
  ['lumen.instance.lock', leftLock(), 'nobody'],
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
    // The app goes by its own number, so another program would prove nothing.
    assert.equal(versionOf(program), ENGINE_VERSION);
    const later = isOlder(program, '0.7.2') ? 'app' : 'Lumen';
    for (const [name, text, who] of SIGNS) {
      const says = who === 'Lumen 0.7.2' ? later : who;
      const size = text === null ? 'a link' : `${text.length} bytes`;
      const what = `${name}, ${size}`;
      const home = aHome(t);
      const { run, asked, answer, folder } = aTakeover(home);
      const data = join(folder, 'data');
      const path = join(data, name);
      mkdirSync(dirname(path), { recursive: true });
      if (text === null) symlinkSync(join(home, 'gone.db'), path);
      else writeFileSync(path, text, { mode: 0o600 });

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
