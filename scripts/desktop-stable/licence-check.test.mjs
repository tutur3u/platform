import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { librariesOf } from '../../apps/desktop/app/src/shared/libraries.ts';
import { engine as pinned } from './engine.mjs';
import {
  approved,
  blocksOf,
  checkApp,
  checkNotices,
  checkSources,
  LicenceStop,
  listOf,
} from './licence-check.mjs';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const line = '='.repeat(78);
const block = (names, text) =>
  `${line}\n${[names].flat().join('\n')}\n${line}\n\n${text}\n`;
const engine = Object.keys(approved.engines)[0];
const { sources } = approved;
const intro = [
  'Open-source licences in Tuturuuu\n',
  'Programs in this app:',
  `Lumen’s engine, SHA-256 before signing ${engine}`,
  ...sources.named.map((name) => `Source: ${sources.address}${name}`),
  '',
  '',
].join('\n');
const app = (...blocks) => ({
  engine,
  libraries: null,
  electron: sources.electron,
  files: approved.electron,
  notices: intro + blocks.join('\n'),
});
const stops = (reason) => (error) => {
  assert.ok(error instanceof LicenceStop, error.message);
  assert.equal(error.reason, reason, error.message);
  return true;
};
const mit = block('left 1.0.0 (MIT)', 'Permission is hereby granted');
const withText = (text) => ({ ...approved, texts: [sha256(text)] });

test('known licences go on, also in a package that is new', () => {
  checkApp(app(mit));
  checkApp(app(block(['a 1 (MIT OR GPL-3.0)', 'b 2 (MIT AND ISC)'], 'Text')));
  checkApp(
    app(block('c 3, in Bun (MIT. The version Prettier 3.9.9 asks for)', 'Text'))
  );
});

test('a licence that was never approved stops', () => {
  for (const licence of ['GPL-3.0', 'MIT AND GPL-3.0', 'SSPL-1.0', 'Custom'])
    assert.throws(
      () => checkApp(app(mit, block(`new 1.0.0 (${licence})`, 'Terms'))),
      stops('new_licence')
    );
});

test('words that name no licence need the approved text', () => {
  const list = withText('Terms');
  checkNotices(
    app(block('a 1 (part) (as stated below)', 'Terms')).notices,
    list
  );
  for (const [name, text] of [
    ['a 1 (part) (as stated below)', 'Other terms'],
    ['a 1 (GPL-3.0)', 'Terms'],
  ])
    assert.throws(
      () => checkNotices(app(block(name, text)).notices, list),
      stops('new_licence')
    );
});

test('a heading that cannot be read does not hide behind the text before', () => {
  const hidden = `${line}\nnew 1.0.0, GPL-3.0\n${line}\n\nTerms\n`;
  assert.throws(() => checkApp(app(mit, hidden)), stops('new_licence'));
  assert.equal(blocksOf(app(mit, hidden).notices).length, 1);
});

test('a licence without a text and an app without a list stop', () => {
  assert.throws(
    () => checkApp(app(block('a 1 (MIT)', ''))),
    stops('missing_notices')
  );
  assert.throws(() => checkApp(app()), stops('missing_notices'));
  const other = { ...app(mit), engine: 'f'.repeat(64) };
  assert.throws(() => checkApp(other), stops('missing_notices'));
});

test('another library than the published sources cover stops', () => {
  const unknown = 'f'.repeat(64);
  const { notices } = app(mit);
  const facts = {
    ...app(mit),
    engine: unknown,
    notices: notices.replace(engine, unknown),
  };
  const same = approved.engines[engine];
  checkApp({ ...facts, libraries: same });
  assert.throws(() => checkApp(facts), stops('missing_source'));
  for (const name of ['bun', 'webkit', 'tinycc'])
    assert.throws(
      () => checkApp({ ...facts, libraries: { ...same, [name]: '9.9.9' } }),
      stops('missing_source')
    );
  for (const electron of ['46.0.0', null])
    assert.throws(
      () => checkApp({ ...app(mit), electron }),
      stops('missing_source')
    );
  const silent = notices.replace(sources.named[0], 'nothing');
  assert.throws(
    () => checkApp({ ...app(mit), notices: silent }),
    stops('missing_source')
  );
});

test('other licence files of Electron stop', () => {
  for (const name of Object.keys(approved.electron)) {
    const files = { ...approved.electron, [name]: 'f'.repeat(64) };
    assert.throws(() => checkApp({ ...app(mit), files }), stops('new_licence'));
  }
});

test('every source file must be public, whole and the approved one', async () => {
  const held = { [sources.entry]: 'index', 'library-source.part001': 'part' };
  const files = Object.entries(held).map(([name, text]) => ({
    name,
    size: text.length,
    sha256: sha256(text),
  }));
  const own = `https://tuturuuu.com/desktop/download/1.1.5/${sources.entry}`;
  const at =
    (change = {}) =>
    async (url) => {
      const text = { ...held, ...change }[url.split('/').at(-1)];
      return new Response(text ?? null, { status: text ? 200 : 404 });
    };
  const asked = [];
  await checkSources(files, own, async (url) => {
    asked.push(url);
    return at()(url);
  });
  assert.deepEqual(asked, [
    own,
    ...files.map(({ name }) => sources.address + name),
  ]);
  const part = 'library-source.part001';
  for (const change of [
    { [part]: undefined },
    { [part]: 'par' },
    { [part]: 'parts' },
    { [part]: 'trap' },
  ])
    await assert.rejects(
      checkSources(files, own, at(change)),
      stops('missing_source')
    );
  await assert.rejects(
    checkSources(files, null, at()),
    stops('missing_source')
  );
  await assert.rejects(
    checkSources(files, own, async (url) =>
      url === own ? new Response(null, { status: 404 }) : at()(url)
    ),
    stops('missing_source')
  );
});

test('a new approval lists known licences apart from other texts', () => {
  const list = listOf(app(mit, block('a 1 (LGPL-2.1)', 'Terms')));
  assert.deepEqual(list.licences, ['MIT']);
  assert.deepEqual(list.words, ['LGPL-2.1']);
  assert.deepEqual(list.texts, [sha256('Terms')]);
});

test('the engine of this release is covered without other words', () => {
  const { notices } = app(mit);
  checkApp({
    ...app(mit),
    engine: pinned.sha256,
    notices: notices.replace(engine, pinned.sha256),
  });
  assert.deepEqual(approved.engines[pinned.sha256], librariesOf(pinned.sha256));
});

test('the check runs before the signing, before a receipt and before a publication', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const inOrder = (path, ...steps) => {
    const places = steps.map((step) => read(path).indexOf(step));
    assert.ok(!places.includes(-1), `${path} lacks a step`);
    assert.deepEqual(
      places,
      places.toSorted((a, b) => a - b),
      path
    );
  };
  const check = 'checkApp(readApp(app, engine.sha256))';
  inOrder('./pack.mjs', check, 'packMacosBundle(app, folder)');
  inOrder(
    './use.mjs',
    'async function check()',
    'checkApp(readApp(candidate, engine.sha256))',
    'planDesktop(',
    'async function installOlder()'
  );
  inOrder(
    '../desktop-publish/run.mjs',
    'checkApp(readApp(app, pinned.sha256))',
    'return snapshot('
  );
});

test('the publication expects the inspector that is here', () => {
  const sum = sha256(readFileSync(new URL('./inspect.mjs', import.meta.url)));
  const run = new URL('../desktop-publish/run.mjs', import.meta.url);
  assert.ok(readFileSync(run, 'utf8').includes(`'${sum}'`));
});
