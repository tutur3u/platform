import assert from 'node:assert/strict';
import test from 'node:test';
import { PAGES_ORIGIN, pageFiles, projectAt } from '../src/main/pages/files.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const LIST = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/assets/app.js': {
    file: 'assets/app.js',
    type: 'text/javascript; charset=utf-8',
  },
};

function files() {
  const read: string[] = [];
  const answer = pageFiles(async (file) => {
    read.push(file);
    return Buffer.from(file === 'list.json' ? JSON.stringify(LIST) : file);
  });
  return { read, answer };
}

test('an address of ours is the main one or names a project', () => {
  assert.equal(projectAt(`${PAGES_ORIGIN}/`), null);
  assert.equal(projectAt(`${PAGES_ORIGIN}/#/graph?a=1`), null);
  assert.equal(projectAt(`${PAGES_ORIGIN}/project/${PROJECT}`), PROJECT);
  assert.equal(projectAt(`${PAGES_ORIGIN}/project/${PROJECT}#/home`), PROJECT);
  for (const address of [
    '',
    'about:blank',
    PAGES_ORIGIN,
    `${PAGES_ORIGIN}/?a`,
    `${PAGES_ORIGIN}/a`,
    `${PAGES_ORIGIN}/project/${PROJECT}/`,
    `${PAGES_ORIGIN}/project/${PROJECT}?a`,
    `${PAGES_ORIGIN}/project/a`,
    `${PAGES_ORIGIN}.evil.example/`,
    `blob:${PAGES_ORIGIN}/a`,
    'tuturuuu-app://this-mac/',
    'https://tuturuuu.com/',
  ])
    assert.equal(projectAt(address), undefined, address);
});

test('only the files of the list are there, each with every protection', async () => {
  const { answer, read } = files();
  for (const [path, file] of [
    ['/', 'index.html'],
    [`/project/${PROJECT}`, 'index.html'],
    ['/assets/app.js', 'assets/app.js'],
  ] as const) {
    const response = await answer(PAGES_ORIGIN + path);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), file);
    const policy = response.headers.get('content-security-policy') ?? '';
    assert.match(
      policy,
      /^default-src 'none'; script-src 'self'; style-src 'self';/
    );
    for (const name of ['connect', 'frame', 'worker', 'media', 'object'])
      assert.match(policy, new RegExp(`${name}-src 'none'`));
    assert.match(policy, /frame-ancestors 'none'/);
    assert.doesNotMatch(policy, /unsafe|blob:|https?:|\*/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  read.length = 0;
  for (const path of [
    '/api/meta',
    '/api/workspaces',
    '/list.json',
    '/old',
    '/assets/',
    '/assets/%2e%2e/list.json',
    '/constructor',
    '/__proto__',
    '//assets/app.js',
  ]) {
    const response = await answer(PAGES_ORIGIN + path);
    assert.equal(response.status, 404, path);
    assert.equal(await response.text(), '');
  }
  assert.equal((await answer('tuturuuu-app://this-mac/')).status, 404);
  assert.deepEqual(read, []);
});

test('a file that is missing says nothing about where it was', async () => {
  const answer = pageFiles(async () => {
    throw new Error('ENOENT /Users/anna');
  });
  const response = await answer(`${PAGES_ORIGIN}/`);
  assert.equal(response.status, 404);
  assert.equal(await response.text(), '');
});

test('a new document reuses only packaged code, styles and fonts', async () => {
  const reads: string[] = [];
  const names = [
    'assets/app.css',
    'assets/app.js',
    'assets/font.woff2',
    'assets/logo.png',
    'news/card.webp',
  ];
  const list = {
    ...LIST,
    ...Object.fromEntries(
      names.map((file) => [
        '/' + file,
        { file, type: 'application/octet-stream' },
      ])
    ),
  };
  const answer = pageFiles(async (file) => {
    if (file === 'list.json') return Buffer.from(JSON.stringify(list));
    reads.push(file);
    return Buffer.from(file);
  });
  for (const route of ['home', 'apps', 'docs']) {
    const doc = await answer(PAGES_ORIGIN + '/#/' + route);
    assert.equal(await doc.text(), 'index.html');
    for (const file of names) {
      const body = await answer(PAGES_ORIGIN + '/' + file);
      assert.equal(body.headers.get('cache-control'), 'no-store');
      assert.equal(await body.text(), file);
    }
  }
  assert.deepEqual(reads, [
    'index.html',
    ...names,
    'index.html',
    'assets/logo.png',
    'news/card.webp',
    'index.html',
    'assets/logo.png',
    'news/card.webp',
  ]);
  assert.equal((await answer('https://example.org/assets/app.js')).status, 404);
});

test('a failed read can recover and an oversized asset is never retained', async () => {
  let tries = 0;
  const answer = pageFiles(async (file) => {
    if (file === 'list.json') return Buffer.from(JSON.stringify(LIST));
    if (++tries === 1) throw new Error('unavailable');
    return new Uint8Array(8 * 1024 * 1024 + 1);
  });
  const url = PAGES_ORIGIN + '/assets/app.js';
  assert.equal((await answer(url)).status, 404);
  for (let i = 0; i < 2; i++) {
    const response = await answer(url);
    assert.equal(response.status, 200);
    await response.body?.cancel();
  }
  assert.equal(tries, 3);
});

test('the shell file cache is bounded per loader', async () => {
  const paths = Array.from({ length: 129 }, (_, i) => '/assets/' + i + '.js');
  const list = Object.fromEntries(
    paths.map((path) => [
      path,
      { file: path.slice(1), type: 'text/javascript' },
    ])
  );
  let reads = 0;
  const read = async (file: string) => {
    if (file === 'list.json') return Buffer.from(JSON.stringify(list));
    reads += 1;
    return Buffer.from(file);
  };
  const answer = pageFiles(read);
  for (const path of paths) await (await answer(PAGES_ORIGIN + path)).text();
  assert.equal(reads, paths.length);
  for (const i of [0, 128]) {
    const body = await answer(PAGES_ORIGIN + paths[i]);
    assert.equal(await body.text(), 'assets/' + i + '.js');
  }
  assert.equal(reads, paths.length + 1);
  await pageFiles(read)(PAGES_ORIGIN + paths[0]);
  assert.equal(reads, paths.length + 2);
});
