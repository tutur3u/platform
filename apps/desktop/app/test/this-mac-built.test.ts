import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Files = typeof import('../src/main/this-mac/files.ts');
type Answer = Files['answer'];

const APP = fileURLToPath(new URL('..', import.meta.url));

/** What a page, a style or a script loads next. */
function* wantedBy(type: string, text: string): Generator<string> {
  const found = type.startsWith('text/javascript')
    ? /^\s*(?:import|export|\})[^;'"]*?['"](\.[^'"]+)['"]/gm
    : type.startsWith('text/css')
      ? /url\(['"]?([^'")]+)['"]?\)/g
      : /<(?:link|script)\b[^>]*?(?:href|src)="([^"]+)"/g;
  for (const [, wanted = ''] of text.matchAll(found)) yield wanted;
}

/** Everything the page loads, from its own address on, and what was refused. */
async function load(answer: Answer, start: string) {
  const loaded = new Set<string>();
  const refused: string[] = [];
  const todo = [start];
  for (let url = todo.pop(); url; url = todo.pop()) {
    if (loaded.has(url) || refused.includes(url)) continue;
    const response = await answer(url, 'en', () => '').catch(() => null);
    if (response?.status !== 200) {
      refused.push(url);
      continue;
    }
    loaded.add(url);
    const type = response.headers.get('content-type') ?? '';
    if (!type.startsWith('text/')) continue;
    for (const wanted of wantedBy(type, await response.text()))
      todo.push(new URL(wanted, url).href);
  }
  return { loaded, refused };
}

// The other pages can't miss a file: their build writes the list of them.
test('the built app refuses nothing that its own page loads', async (t) => {
  const place = mkdtempSync(join(tmpdir(), 'built-'));
  t.after(() => rmSync(place, { recursive: true, force: true }));
  const tsc = join(APP, 'node_modules/typescript/bin/tsc');
  const out = join(place, 'dist');
  execFileSync(
    process.execPath,
    [tsc, '-p', 'tsconfig.build.json', '--outDir', out],
    { cwd: APP, stdio: 'pipe' }
  );
  symlinkSync(join(APP, 'assets'), join(place, 'assets'));
  writeFileSync(join(place, 'package.json'), '{"type":"module"}');
  const { answer, MODULES, PAGE_URL, SHARED } = (await import(
    pathToFileURL(join(out, 'main/this-mac/files.js')).href
  )) as Files;

  const { loaded, refused } = await load(answer, PAGE_URL);
  assert.deepEqual(refused, []);
  const scripts = [...loaded].filter((url) => url.endsWith('.js')).sort();
  assert.deepEqual(
    scripts,
    [...MODULES, ...SHARED.map((name) => `shared/${name}`)]
      .map((name) => new URL(`/${name}.js`, PAGE_URL).href)
      .sort()
  );

  // It notices one that is missing.
  const without = await load(
    async (url, ...rest) =>
      url.endsWith('/sound.js')
        ? new Response(null, { status: 404 })
        : answer(url, ...rest),
    PAGE_URL
  );
  assert.deepEqual(without.refused, [new URL('/sound.js', PAGE_URL).href]);
});
