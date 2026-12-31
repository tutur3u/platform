import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { APP_PAGES } from '../../apps/desktop/app/pages/src/ui/app/pages.ts';
import {
  APART_APPS,
  SHARED_APPS,
} from '../../apps/desktop/app/src/shared/apps/apart.ts';
import { ONLY_IN_DEV } from '../../apps/desktop/app/src/shared/apps/only-in-dev.ts';
import { makeCanary } from './make.mjs';
import { assertPages, WAITING_PAGES } from './pages.mjs';
import { CANARY, TRIAL } from './rule.mjs';

const root = join(import.meta.dirname, '../..');
const APP = 'apps/desktop/app';
const LIST = `${APP}/pages/src/ui/app/pages.ts`;
const early = (app) => ({
  message: `These pages may not be in this app yet: ${app}`,
});

/** A source that has this list of its pages, and our lists of the apps. */
function withPages(t, text) {
  const folder = mkdtempSync(join(tmpdir(), 'pages-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(join(root, APP, 'src/shared'), join(folder, APP, 'src/shared'), {
    recursive: true,
  });
  mkdirSync(dirname(join(folder, LIST)), { recursive: true });
  writeFileSync(join(folder, LIST), text);
  return folder;
}
const listed = (...apps) =>
  `export const APP_PAGES: readonly { app: string }[] = ${JSON.stringify(apps.map((app) => ({ app })))};\n`;

test('the pages of this source are the ones that may be in Canary', async () => {
  assert.deepEqual(WAITING_PAGES, ['finance', 'track', 'inventory']);
  await assertPages(root);
  assert.deepEqual(
    APP_PAGES.map(({ app }) => app).sort(),
    [...APART_APPS, ...SHARED_APPS]
      .filter((app) => !ONLY_IN_DEV.includes(app))
      .sort()
  );
});

test('each page that waits is refused, and each that nobody has listed', async (t) => {
  await assertPages(withPages(t, listed('notes', 'docs')));
  for (const app of [...WAITING_PAGES, 'drive', 'mail', 'toString'])
    await assert.rejects(
      assertPages(withPages(t, listed('notes', app))),
      early(app)
    );
  for (const text of ['export {};\n', listed()])
    await assert.rejects(assertPages(withPages(t, text)), {
      message: 'The source does not say which pages it has',
    });
});

/** The real step, with a copy of this source. */
function theStep(t, id) {
  const folder = mkdtempSync(join(tmpdir(), 'pages-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const path of [APP, 'scripts/desktop-nightly'])
    cpSync(join(root, path), join(folder, path), {
      recursive: true,
      filter: (from) => !['node_modules', 'dist'].includes(basename(from)),
    });
  const engine = 'not a real engine';
  writeFileSync(join(folder, 'engine'), engine);
  const make = () =>
    makeCanary({
      id,
      folder,
      engine: join(folder, 'engine'),
      sha256: createHash('sha256').update(engine).digest('hex'),
      certificate: 'developer-id',
      lumenFormat: '1',
      name: '0.7.0',
      commit: 'b'.repeat(40),
    });
  const config = () =>
    readFileSync(join(folder, APP, 'src/main/config.ts'), 'utf8');
  return { config, folder, make };
}

test('the step stops before it changes anything', async (t) => {
  for (const id of [CANARY, TRIAL]) {
    const { config, folder, make } = theStep(t, id);
    writeFileSync(join(folder, LIST), listed('notes', 'finance'));
    const before = config();
    await assert.rejects(make(), early('finance'));
    assert.equal(config(), before);
  }
});
