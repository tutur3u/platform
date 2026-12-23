import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import config from '../../apps/desktop/return-address/cloudflare.config.ts';
import worker from '../../apps/desktop/return-address/worker.mjs';

const folder = new URL('../../apps/desktop/return-address/', import.meta.url);
const host = 'https://desktop.tuturuuu.com';
const file = `${host}/.well-known/apple-app-site-association`;
const ask = (url, init) => worker.fetch(new Request(url, init));

function safe(response) {
  for (const name of ['location', 'set-cookie', 'access-control-allow-origin'])
    assert.equal(response.headers.get(name), null, name);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
}

test('serves the Apple file, which names only the desktop app', async () => {
  const response = await ask(file);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json');
  safe(response);
  assert.deepEqual(await response.json(), {
    webcredentials: { apps: ['8H6TTBD6T8.com.tuturuuu.desktop'] },
  });
  const head = await ask(file, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('shows a fixed page that knows nothing of its address', async () => {
  const page = `${host}/signed-in`;
  const plain = await (await ask(page)).text();
  assert.match(plain, /Go back to the Tuturuuu app/u);
  assert.match(plain, /Never share this page’s address/u);
  assert.doesNotMatch(
    plain,
    /<(?:script|link|img|iframe|form|a|style)\b|https?:/iu
  );
  for (const end of ['', '?', '?code=secret&state=secret', '?a=<script>?b=1']) {
    const response = await ask(page + end);
    assert.equal(response.status, 200, end);
    assert.equal(await response.text(), plain, end);
    safe(response);
    for (const [, value] of response.headers)
      assert.doesNotMatch(value, /secret|script/u);
    assert.deepEqual(Object.fromEntries(response.headers), {
      'cache-control': 'no-store',
      'content-security-policy':
        "default-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
      'content-type': 'text/html; charset=utf-8',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
  }
  const head = await ask(`${page}?code=secret`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('answers everything else with an empty 404', async () => {
  const others = [
    `${host}/`,
    `${host}/signed-in/?code=secret&state=secret`,
    `${host}/signed-in/x`,
    `${host}/Signed-In`,
    `${host}/signed-in%3Fcode=secret`,
    `${host}//signed-in`,
    `${host}/vi/signed-in`,
    `${host}:8443/signed-in`,
    `http://desktop.tuturuuu.com/signed-in`,
    `https://tuturuuu.com/signed-in`,
    `${host}/apple-app-site-association`,
    `${file}/`,
    `${file}?code=secret`,
    `${host}/.well-known/Apple-App-Site-Association`,
    `${host}/.well-known/assetlinks.json`,
    `${host}//.well-known/apple-app-site-association`,
    `${host}/.well-known%2Fapple-app-site-association`,
    `${host}/robots.txt`,
    `${host}:8443/.well-known/apple-app-site-association`,
    file.replace('https:', 'http:'),
    file.replace('desktop.', ''),
    file.replace('desktop.', 'other.'),
  ];
  const answers = [
    ...others.map((url) => [url, ask(url)]),
    ...['POST', 'PUT', 'DELETE', 'OPTIONS'].map((method) => [
      method,
      ask(file, { method }),
    ]),
    ...['POST', 'PUT', 'DELETE', 'OPTIONS'].map((method) => [
      `${method} on the page`,
      ask(`${host}/signed-in`, { method }),
    ]),
  ];
  for (const [name, answer] of answers) {
    const response = await answer;
    assert.equal(response.status, 404, name);
    assert.equal(await response.text(), '', name);
    assert.equal(response.headers.get('cache-control'), 'no-store', name);
    safe(response);
  }
});

test('has one address, no data, no secrets and no logs', () => {
  assert.deepEqual(config, {
    accountId: 'e8912e2867beecc673d171907bf09649',
    worker: {
      name: 'tuturuuu-desktop-return',
      compatibilityDate: '2026-09-28',
      entrypoint: 'worker.mjs',
      workersDev: false,
      previewUrls: false,
      domains: ['desktop.tuturuuu.com'],
      observability: { enabled: false },
    },
  });
  assert.deepEqual(readdirSync(folder).sort(), [
    'cloudflare.config.ts',
    'worker.mjs',
  ]);
  assert.doesNotMatch(
    readFileSync(new URL('worker.mjs', folder), 'utf8'),
    /\bimport\b|console\.|\bfetch\((?!request\))/u
  );
});
