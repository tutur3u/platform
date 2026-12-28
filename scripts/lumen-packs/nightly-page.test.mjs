import assert from 'node:assert/strict';
import test from 'node:test';
import { IMAGE } from './nightly.mjs';
import worker from './nightly.worker.mjs';

const base = 'https://tuturuuu.com/desktop/nightly/';
const valid = {
  app: 'com.tuturuuu.desktop.nightly',
  name: 'Tuturuuu (Nightly)',
  processor: 'arm64',
  version: '1.2.3',
  build: 10203,
  macos: '13.0',
  files: { image: { name: IMAGE, size: 123, sha256: 'a'.repeat(64) } },
};

function request(path, data, size = 123, method = 'GET') {
  const NIGHTLY = {
    async get(key) {
      assert.equal(key, 'current/latest.json');
      return (
        data && {
          size: new TextEncoder().encode(JSON.stringify(data)).length,
          json: async () => data,
        }
      );
    },
    async head(key) {
      assert.equal(key, 'fixed/1.2.3/' + IMAGE);
      return size === null ? null : { size };
    },
  };
  return worker.fetch(new Request(base + path, { method }), { NIGHTLY });
}

for (const [path, lang, warning] of [
  ['', 'en', 'separate folder'],
  ['vi/', 'vi', 'thư mục riêng'],
]) {
  test(`Nightly download in ${lang} uses the fixed image`, async () => {
    const result = await request(path, valid);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('Cache-Control'), 'no-store');
    const html = await result.text();
    assert.ok(html.includes(`<html lang="${lang}">`));
    assert.ok(html.includes(warning));
    assert.ok(html.includes('Apple silicon · macOS 13.0'));
    assert.ok(html.includes(`href="/desktop/nightly/1.2.3/${IMAGE}" download`));
    assert.ok(!html.includes('/desktop/download/'));
    const head = await request(path, valid, 123, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.equal((await request(path, valid, 123, 'POST')).status, 405);
  });

  test(`no fallback download in ${lang}`, async () => {
    for (const [data, size, status] of [
      [null, 123, 200],
      [valid, 0, 503],
      [valid, null, 503],
      [{ ...valid, version: '1.2.3-beta' }, 123, 503],
      [{ ...valid, macos: '<script>' }, 123, 503],
      [{ ...valid, app: 'com.tuturuuu.desktop' }, 123, 503],
      [{ ...valid, processor: 'x64' }, 123, 503],
    ]) {
      const result = await request(path, data, size);
      assert.equal(result.status, status);
      const html = await result.text();
      assert.ok(html.includes('role="status"'));
      assert.ok(!html.includes('<script>'));
      assert.ok(!html.includes('.dmg'));
    }
  });
}

test('reject oversized listings before parsing them', async () => {
  let parsed = false;
  const response = await worker.fetch(new Request(base), {
    NIGHTLY: {
      async get() {
        return {
          size: 16385,
          async json() {
            parsed = true;
            return valid;
          },
        };
      },
    },
  });
  assert.equal(response.status, 503);
  assert.equal(parsed, false);
  assert.ok(!(await response.text()).includes('.dmg'));
});
