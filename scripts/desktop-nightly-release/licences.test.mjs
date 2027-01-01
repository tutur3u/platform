import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { assertLicences } from './audit.mjs';
import { engine } from './engine-pin.mjs';
import { complete } from './licences.mjs';

const moduleOf = (text) => `export default ${JSON.stringify(text)};\n`;
const page = moduleOf(
  'Open-source licences in Tuturuuu\n\nPrograms in this app:\nexample\n\nMIT\n'
);
const LISTED = { type: 'text/javascript; charset=utf-8' };
/** Reads from the packed app. */
const app =
  (js, file = 'assets/licences.js') =>
  (path) =>
    ({
      'dist/pages/list.json': JSON.stringify({
        '/assets/licences.js': { file, ...LISTED },
      }),
      'dist/pages/assets/licences.js': js,
    })[path];

test('an app without the licences of its engine is never signed', () => {
  const whole = complete(page);
  assertLicences(app(whole));
  for (const wrong of [
    app(page),
    app(whole, 'assets/other.js'),
    app(whole.replace('ffmpeg-source', 'other-source')),
    app(whole.replace(engine.sha256, 'a'.repeat(64))),
    app(whole.replace('WebKit', 'Webkit')),
  ])
    assert.throws(() => assertLicences(wrong));
  // The texts belong to one engine, and go in once.
  assert.throws(() => assertLicences(app(whole), 'f'.repeat(64)));
  assert.throws(() => complete(whole));
});

test('the sources stand beside the engine in the list', () => {
  const text = JSON.parse(complete(page).slice('export default '.length, -2));
  const at = text.indexOf(`before signing ${engine.sha256}\nFFmpeg source: `);
  assert.ok(at > text.indexOf('example\n') && at < text.indexOf('\nMIT\n'));
  for (const file of [
    'ffmpeg-source.tar.gz',
    'webkit-source.json',
    'blink-source.json',
  ])
    assert.ok(
      text.includes(`https://tuturuuu.com/desktop/download/1.1.0/${file}\n`)
    );
});

test('the licences go in once the page is made, and before the app is packed', () => {
  const steps = readFileSync(
    new URL('./build.sh', import.meta.url),
    'utf8'
  ).split('\n');
  const found = [
    'build:pages',
    'desktop-nightly-release/licences.mjs',
    'electron-builder ',
  ].map((text) => steps.findIndex((one) => one.includes(text)));
  assert.ok(!found.includes(-1));
  assert.deepEqual(
    found,
    found.toSorted((a, b) => a - b)
  );
});
