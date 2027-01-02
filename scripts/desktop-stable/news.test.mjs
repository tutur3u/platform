import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appTest } from './app-fixture.mjs';
import { copiedApp } from './app-copy.mjs';
import { pathToFileURL } from 'node:url';
import { assertStamped, stampNews } from './news.mjs';

const APP = 'apps/desktop/app';
const NEWS = `${APP}/src/shared/news`;

appTest('the release shows its version, build, time and changes', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'stable-news-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(join(copiedApp(), NEWS), join(folder, NEWS), { recursive: true });
  const manifest = JSON.stringify({ version: '1.1.2' });
  writeFileSync(join(folder, APP, 'package.json'), manifest);

  await stampNews(folder, new Date('2026-12-29T09:15:30.250Z'));
  const { href } = pathToFileURL(join(folder, NEWS, 'built.ts'));
  const { BUILT } = await import(`${href}?written`);
  const [{ changes, ...build }, ...others] = BUILT;
  assert.deepEqual(build, {
    version: '1.1.2',
    number: 10102,
    at: '2026-12-29T09:15:30Z',
  });
  assert.ok(changes.length > 0);
  assert.deepEqual(others, []);

  const made = `x\nexport const BUILT = ${JSON.stringify(BUILT, null, 2)};\n`;
  assertStamped(made, '1.1.2');
  for (const [text, version] of [
    [made, '1.1.99'],
    ['export const BUILT = [];\n', '1.1.2'],
    ['', '1.1.2'],
  ])
    assert.throws(() => assertStamped(text, version), /version, build/u);
  // Twice would leave two times in one app.
  await assert.rejects(async () => stampNews(folder));
});
