import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { EASY_APP_ID, internalHasBuild, uploadInternal } from './play-beta.mjs';

test('EASY goes to its internal track with its own access and Vietnamese notes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'play-easy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'easy.aab');
  writeFileSync(file, 'bundle');
  writeFileSync(join(dir, 'whatsnew-vi'), 'Bản mới\n');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    calls.push({ url: String(url), method: 'GET', ...options });
    const path = new URL(url).pathname;
    const body = path.endsWith('/edits')
      ? { id: 'e1' }
      : path.endsWith('/bundles')
        ? { versionCode: 107 }
        : path.endsWith('/tracks')
          ? { tracks: [{ track: 'internal' }] }
          : {};
    return new Response(JSON.stringify(body), { status: 200 });
  });

  let checks = 0;
  await uploadInternal('107', file, dir, EASY_APP_ID, () => checks++, 'token');
  assert.equal(checks, 1);
  assert.ok(calls.some(({ url }) => url.includes(':commit')));
  for (const { url, headers } of calls) {
    assert.match(
      url,
      /^https:\/\/androidpublisher\.googleapis\.com\/.*\/applications\/com\.tuturuuu\.partner\.easylearningcenter\//u
    );
    assert.equal(headers.Authorization, 'Bearer token');
  }
  const [put, ...others] = calls.filter(({ method }) => method === 'PUT');
  assert.equal(others.length, 0);
  assert.match(put.url, /\/tracks\/internal$/u);
  assert.deepEqual(JSON.parse(put.body), {
    track: 'internal',
    releases: [
      {
        versionCodes: ['107'],
        status: 'completed',
        releaseNotes: [{ language: 'vi', text: 'Bản mới' }],
      },
    ],
  });

  // Neither app can use the other one's account.
  calls.length = 0;
  await assert.rejects(internalHasBuild('107', EASY_APP_ID), /another Google/u);
  await assert.rejects(
    internalHasBuild('107', undefined, 'token'),
    /another Google/u
  );
  assert.deepEqual(calls, []);
});
