import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  answer,
  MESSAGE_URL,
  MODULES,
  PAGE_URL,
} from '../src/main/this-mac/files.ts';

const folder = (path: string) => new URL(`../${path}`, import.meta.url);
const get = (address: string, body = '') => answer(address, 'en', () => body);
/** Its own files, and the named shared sidebar and layout modules. */
const FROM_HERE =
  /^(?:\.\/[a-z]+|\.\.\/shared\/(?:side\/(?:list|plain)|home-(?:layout|editor)))\.ts$/;

test('the page gets every module it has, and nothing beside them', async () => {
  const pages = readdirSync(folder('src/page')).map((name) =>
    name.replace(/\.ts$/, '')
  );
  // The icons are drawn into the page before it leaves the app.
  assert.deepEqual(
    [...MODULES].sort(),
    pages.filter((name) => name !== 'icons').sort()
  );
  for (const name of MODULES) {
    const source = readFileSync(folder(`src/page/${name}.ts`), 'utf8');
    // Types are gone before the page gets the file.
    const loaded = source.replace(/^import type [^;]*;/gm, '');
    for (const [, wanted = ''] of loaded.matchAll(/(?:from|import) '(.*?)'/g))
      assert.match(wanted, FROM_HERE, `${name} loads ${wanted}`);
  }
  for (const name of ['home-layout', 'home-editor']) {
    const source = readFileSync(folder(`src/shared/${name}.ts`), 'utf8');
    for (const [, wanted] of source.matchAll(/(?:from|import) '(.*?)'/g))
      assert.equal(wanted, './home-layout.ts');
  }
  for (const path of [
    'main.js',
    '..%2fmain%2fmain.js',
    '../main/main.js',
    'icons.js',
    'package.json',
    'this-mac',
    'start.js/',
  ])
    assert.equal((await get(`${PAGE_URL}${path}`)).status, 404, path);
  assert.equal((await get('tuturuuu-app://other/')).status, 404);
  // They bring nothing else along, or the page would not start.
  for (const name of ['list', 'plain']) {
    const source = readFileSync(folder(`src/shared/side/${name}.ts`), 'utf8');
    const loaded = source.replace(/^import type [^;]*;/gm, '');
    for (const [, wanted] of loaded.matchAll(/(?:from|import) '(.*?)'/g))
      assert.equal(wanted, './list.ts');
    const { pathname } = new URL(`../shared/side/${name}.js`, PAGE_URL);
    assert.equal(pathname, `/shared/side/${name}.js`);
  }
});

test('no page may load, send or run anything from outside', async () => {
  const page = await get(PAGE_URL);
  const message = await get(MESSAGE_URL, '<h1>Hello</h1>');
  for (const { headers } of [page, message]) {
    const policy = headers.get('content-security-policy') ?? '';
    assert.match(policy, /default-src 'none'/);
    assert.match(policy, /form-action 'none'/);
    assert.match(policy, /base-uri 'none'/);
    assert.doesNotMatch(policy, /unsafe|https?:|\*|connect-src|img-src/);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
  }
  assert.match(
    page.headers.get('content-security-policy') ?? '',
    /^sandbox allow-scripts;/
  );
  // A message holds text of the person, so no script may run there at all.
  assert.doesNotMatch(
    message.headers.get('content-security-policy') ?? '',
    /script-src/
  );
  const body = await message.text();
  assert.match(body, /<h1>Hello<\/h1>/);
  assert.doesNotMatch(body, /<script/);
});
