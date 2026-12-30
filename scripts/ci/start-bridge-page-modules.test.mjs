import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const read = (app, name) =>
  readFileSync(path.join(root, 'apps', app, 'src/start-bridge', name), 'utf8');
const found = (text, pattern) =>
  [...new Set([...text.matchAll(pattern)].map((match) => match[1]))].sort();

const apps = readdirSync(path.join(root, 'apps')).filter((app) =>
  existsSync(
    path.join(root, 'apps', app, 'src/start-bridge/page-modules.bridge.gen.ts')
  )
);

test('the apps with page modules are found', () => {
  for (const app of ['admin', 'contacts', 'git', 'teach'])
    assert.ok(apps.includes(app), app);
});

// A page that is listed without a module answers every visitor with an error.
for (const app of apps)
  test(`${app}: every listed page has its module, and no other`, () => {
    const pages = found(
      read(app, 'page-registry.bridge.gen.ts'),
      /\bfile: ["']([^"']+)["']/gu
    );
    const modules = found(
      read(app, 'page-modules.bridge.gen.ts'),
      /^ {2}["'](src\/[^"']+)["']: \{/gmu
    );
    assert.ok(pages.length > 0);
    assert.deepEqual(modules, pages);
  });
