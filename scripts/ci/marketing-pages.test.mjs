import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MARKETING_PAGES, MARKETING_PROBES } from './marketing-pages.mjs';
import {
  SATELLITE_WORKERS,
  satelliteConfig,
} from './satellite-workers-production.mjs';

const root = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../apps/marketing/src/app/[locale]'
);

test('a Marketing release reads every public page in both languages', () => {
  const pages = globSync('**/page.tsx', { cwd: root })
    .map((file) =>
      path
        .dirname(file)
        .split(path.sep)
        .filter((part) => part !== '.' && !/^\(.*\)$/u.test(part))
        .map((part) => `/${part}`)
        .join('')
    )
    .sort();
  assert.ok(pages.includes('') && pages.includes('/about'));
  assert.deepEqual([...MARKETING_PAGES].sort(), pages);
  assert.deepEqual(satelliteConfig('marketing').probes, MARKETING_PROBES);
  assert.equal(MARKETING_PROBES.length, 2 * pages.length);
  for (const probe of ['', '/vi', '/about', '/vi/about', '/vi/products/tasks'])
    assert.ok(MARKETING_PROBES.includes(probe), probe);
});

test('no other satellite reads the Marketing pages', () => {
  for (const app of Object.keys(SATELLITE_WORKERS).filter(
    (name) => name !== 'marketing'
  ))
    assert.ok(
      !satelliteConfig(app, { env: {}, mountedBases: [] }).probes.includes(
        '/about'
      ),
      app
    );
});
