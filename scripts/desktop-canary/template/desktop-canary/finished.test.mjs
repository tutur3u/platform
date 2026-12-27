import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertRule, filesOf, formatsIn } from './finished.mjs';
import { formatsOf } from './make.mjs';
import {
  assertMayHoldKeys,
  assertMayListen,
  CANARY,
  engineOf,
  TRIAL,
} from './rule.mjs';

const NIGHTLY = 'com.tuturuuu.desktop.nightly';
const ELECTRON =
  'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';
const OTHER = 'Contents/Resources/other';
const RULE = '113635.100.6.1.13] exists and 113635.100.6.2.6] exists';
const APPLES = '113635.100.6.2.1]';

/** A Nightly as it is, with a text more in one of its files. */
const look = ({ archive = '', electron = '', other = '' } = {}) => {
  const asar = Buffer.from(`${RULE} ${archive}`);
  return assertRule(NIGHTLY, asar, [
    ['Contents/Resources/app.asar', asar],
    [ELECTRON, Buffer.from(`one ${APPLES} exists ${electron}`)],
    [OTHER, Buffer.from(`something ${other}`)],
  ]);
};
const refused = (text, path) => ({
  message: `This app holds something of Canary: ${text}, ${path}`,
});

test('a Nightly passes with the text that Electron brings', () => {
  assert.equal(look(), 'the rule of the release, and nothing of Canary');
});

for (const text of ['desktop.canary', '113635.100.6.1.12', APPLES]) {
  test(`${text} is refused in the archive`, () => {
    assert.throws(() => look({ archive: text }), refused(text, 'app.asar'));
  });
  test(`${text} is refused in another file`, () => {
    assert.throws(() => look({ other: text }), refused(text, OTHER));
  });
  // Electron's own text is there already, so this is the second one.
  test(`${text} more is refused in Electron's program`, () => {
    assert.throws(() => look({ electron: text }), refused(text, ELECTRON));
  });
}

test('one engine may hold keys and listen, and the build stops for every other', () => {
  assertMayHoldKeys(engineOf(CANARY));
  assertMayListen(engineOf(CANARY));
  for (const name of [
    engineOf(TRIAL),
    'com.tuturuuu.desktop.canary.first',
    'com.tuturuuu.desktop.canary.lumen',
    'com.tuturuuu.desktop.canary.trial.lumen',
    'com.tuturuuu.desktop.nightly.lumen',
    '',
    undefined,
  ]) {
    assert.throws(() => assertMayHoldKeys(name), {
      message: 'An engine with this name never holds a key',
    });
    assert.throws(() => assertMayListen(name), {
      message: 'No app with this engine uses the microphone for Lumen',
    });
  }
});

test('a real folder: its links are followed, and each file counts once', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'finished-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const app = join(folder, 'made-up.app');
  const framework = 'Contents/Frameworks/Electron Framework.framework';
  mkdirSync(join(app, framework, 'Versions/A'), { recursive: true });
  mkdirSync(join(app, 'Contents/Resources'));
  const asar = Buffer.from(RULE);
  writeFileSync(join(app, 'Contents/Resources/app.asar'), asar);
  writeFileSync(join(app, ELECTRON), `one ${APPLES} exists`);
  symlinkSync('A', join(app, framework, 'Versions/Current'));
  symlinkSync(
    'Versions/Current/Electron Framework',
    join(app, framework, 'Electron Framework')
  );
  assert.deepEqual(
    filesOf(app)
      .map(([path]) => path)
      .sort(),
    [ELECTRON, 'Contents/Resources/app.asar']
  );
  assert.equal(
    assertRule(NIGHTLY, asar, filesOf(app)),
    'the rule of the release, and nothing of Canary'
  );

  writeFileSync(join(app, OTHER), `two ${APPLES} exists`);
  assert.throws(
    () => assertRule(NIGHTLY, asar, filesOf(app)),
    refused(APPLES, OTHER)
  );
  rmSync(join(app, OTHER));
  writeFileSync(join(folder, 'outside'), 'three');
  symlinkSync('../../../outside', join(app, OTHER));
  assert.throws(() => filesOf(app), { message: 'A link leads out of the app' });
});

test('a finished app says which data it can open, as text', () => {
  const says = (list, lumen) => () =>
    formatsIn({ TuturuuuStoreFormats: list, LumenDataFormat: lumen });
  assert.equal(
    says('1 2 10', '23')(),
    'it can open 1 2 10 of the planner and 23 of Lumen'
  );
  const none = { message: 'This app does not say which data it can open' };
  for (const list of [
    undefined,
    '',
    1,
    ['1'],
    '2',
    '1  2',
    '1 02',
    '1 2\n',
    '1,2',
  ])
    assert.throws(says(list, '23'), none);
  for (const lumen of [undefined, '', 23, '0', '23 119', '23\n'])
    assert.throws(says('1', lumen), none);
});

test('the source says which formats of the planner it can open', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'formats-'));
  t.after(() => rmSync(folder, { recursive: true }));
  let count = 0;
  const says = (database, list) => {
    count += 1;
    const root = join(folder, String(count));
    const place = join(root, 'apps/desktop/app/src/main/this-mac');
    mkdirSync(place, { recursive: true });
    writeFileSync(join(place, 'database.ts'), database);
    if (list) writeFileSync(join(place, 'formats.ts'), list);
    return formatsOf(root);
  };
  const first = 'export const FORMAT = 1;\n';
  const fromList = 'export const FORMAT = Math.max(...FORMATS);\n';
  const list = (text) => `export const FORMATS: readonly number[] = ${text};\n`;
  assert.equal(await says(first), '1');
  assert.equal(await says(fromList, list('[1, 10, 2]')), '1 2 10');
  const none = {
    message: 'The source does not say which formats it can open',
  };
  // A number of its own could be higher than the list says.
  for (const database of [
    'export const FORMAT = 3;\n',
    first,
    '',
    fromList + first,
  ])
    await assert.rejects(says(database, list('[1, 2]')), none, database);
  for (const database of [
    'export const FORMAT = 3;\n',
    fromList,
    '',
    first + first,
  ])
    await assert.rejects(says(database), none, database);
  await assert.rejects(says(fromList, 'export const OTHERS = [1];\n'), none);
  for (const text of ['[]', '[2]', '[1, 1]', '[1, 0]', '[1, 1.5]'])
    await assert.rejects(says(fromList, list(text)), none, text);
  for (const text of ["['1']", "'1'"])
    await assert.rejects(
      says(fromList, `export const FORMATS = ${text};\n`),
      none,
      text
    );
});

test('Canary requires both Developer ID rules and rejects mixed signing', () => {
  const own = "signedAs('com.tuturuuu.desktop.canary')";
  const engine = "signedAs('com.tuturuuu.desktop.canary.engine')";
  const check = (text) => assertRule(CANARY, Buffer.from(text), []);
  const valid = [RULE, own, engine].join(' ');
  assert.equal(check(valid), 'its own rule, and no other');
  for (const part of [own, engine, ...RULE.split(' and ')]) {
    assert.throws(() => check(valid.replace(part, '')), /not got its rule/);
  }
  for (const part of [
    APPLES,
    '113635.100.6.1.12',
    "signedAs('com.tuturuuu.desktop.canary.trial')",
  ]) {
    assert.throws(() => check(valid + part), /another rule/);
  }
});
