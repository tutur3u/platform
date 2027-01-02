import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { check, entriesIn, isInApp, reasonIn } from './desktop-news-check.mjs';

const APP = 'apps/desktop/app/';
const NEWS = `${APP}src/shared/news`;
const entry = (id) => `  {\n    id: '${id}',\n    about: 'chat',\n  },\n`;

/** GitHub with one pull request. `before` and `after` are its news files. */
function github({ files, body = '', before = {}, after = before, fails = 0 }) {
  const asked = [];
  let left = fails;
  const commits = { base: before, head: after };
  const ask = async (path, raw) => {
    asked.push(path);
    if (left-- > 0) return { ok: false, status: 502 };
    const answer = (value) => ({
      ok: true,
      json: async () => value,
      text: async () => value,
    });
    const page = /^pulls\/7\/files\?per_page=100&page=(\d+)$/.exec(path)?.[1];
    if (page) return answer(files.slice((page - 1) * 100, page * 100));
    if (path === 'pulls/7')
      return answer({ body, base: { sha: 'base' }, head: { sha: 'head' } });
    const [, name, commit] =
      /^contents\/apps\/desktop\/app\/src\/shared\/news(?:\/([^?]+))?\?ref=(\w+)$/.exec(
        path
      ) ?? [];
    assert.ok(commit, path);
    assert.equal(raw === true, name !== undefined);
    return answer(
      name
        ? commits[commit][name]
        : Object.keys(commits[commit]).map((file) => ({ name: file }))
    );
  };
  return { ask, asked };
}
const named = (...names) => names.map((filename) => ({ filename }));
const changed = named(`${APP}src/main/main.ts`);

test('only what ends up in the app needs a decision', () => {
  for (const path of [
    'src/main/main.ts',
    'src/shared/chat-types-list.ts',
    'pages/src/ui/app/home.tsx',
    'pages/news-added/one.webp',
    'assets/app-icons/neon.png',
  ])
    assert.ok(isInApp(APP + path), path);
  for (const path of [
    `${APP}test/main.test.ts`,
    `${APP}pages/test/home.test.tsx`,
    `${APP}pages/src/chat/chat.test.ts`,
    `${APP}pages/src/chat/types.ts`,
    `${APP}pages/src/data/erase-types.ts`,
    `${APP}pages/src/data/exceljs-cell.d.ts`,
    `${APP}packaging/programs.mjs`,
    `${APP}package.json`,
    `${NEWS}/changes.ts`,
    'apps/web/src/main.ts',
    'scripts/desktop-canary/prepare.mjs',
  ])
    assert.equal(isInApp(path), false, path);
});

test('a reason has to be a real one', () => {
  for (const [body, reason] of [
    ['No news: only faster tests', 'only faster tests'],
    ['Text\r\n\r\nno news:   chỉ dọn mã\r\nMore', 'chỉ dọn mã'],
    ['- **No news:** a refactoring', 'a refactoring'],
  ])
    assert.equal(reasonIn(body), reason);
  for (const body of [
    null,
    '',
    'No news',
    'No news:',
    'No news: \nThe next line is no reason',
    'No news: <reason>',
    'No news: -',
    'There is no news: about this',
    '<!-- No news: an example -->',
    '<!--\nNo news: a comment without an end',
  ])
    assert.equal(reasonIn(body), null, String(body));
});

test('a change without an entry or a reason is told what to do', async () => {
  const before = { 'changes.ts': entry('old') };
  const help = await check(github({ files: changed, before }).ask, 7);
  assert.match(help, /changes\.ts/);
  assert.match(help, /No news: <reason>/);
  // Words alone are no entry.
  const after = { 'changes.ts': `${entry('old')}  // better words\n` };
  assert.ok(await check(github({ files: changed, before, after }).ask, 7));
});

test('a new entry is enough, and one that only moved is not', async () => {
  const before = { 'changes.ts': entry('old'), 'earlier.ts': entry('first') };
  const added = { ...before, 'changes.ts': entry('new') + entry('old') };
  const moved = {
    'changes.ts': '',
    'earlier.ts': entry('old') + entry('first'),
  };
  const say = (after) =>
    check(github({ files: changed, before, after }).ask, 7);
  assert.equal(await say(added), null);
  assert.ok(await say(moved));
});

test('a reason is enough, and nothing else is read then', async () => {
  const { ask, asked } = github({
    files: changed,
    body: 'No news: a log line',
  });
  assert.equal(await check(ask, 7), null);
  assert.equal(asked.length, 2);
});

test('other pull requests are left alone', async () => {
  const { ask, asked } = github({ files: named(`${APP}test/a.test.ts`) });
  assert.equal(await check(ask, 7), null);
  assert.equal(asked.length, 1);
});

test('a file that left the app, or one on a later page, counts', async () => {
  const before = { 'changes.ts': '' };
  const gone = [
    { filename: 'docs/old.ts', previous_filename: `${APP}src/main/old.ts` },
  ];
  assert.ok(await check(github({ files: gone, before }).ask, 7));
  const many = named(...Array.from({ length: 100 }, (_, i) => `docs/${i}`));
  const { ask } = github({ files: [...many, ...changed], before });
  assert.ok(await check(ask, 7));
});

test('a short fault of GitHub is waited out, and a long one is no pass', async () => {
  const body = 'No news: a log line';
  assert.equal(
    await check(github({ files: changed, body, fails: 2 }).ask, 7),
    null
  );
  await assert.rejects(
    check(github({ files: changed, body, fails: 9 }).ask, 7),
    /502/
  );
});

test('it finds every entry of the real files', () => {
  const folder = join(import.meta.dirname, '../..', NEWS);
  const sources = readdirSync(folder)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => readFileSync(join(folder, name), 'utf8'));
  const all = sources.join('\n').match(/^ {4}id: /gm) ?? [];
  assert.ok(all.length > 50);
  assert.equal(entriesIn(sources).size, all.length);
});
