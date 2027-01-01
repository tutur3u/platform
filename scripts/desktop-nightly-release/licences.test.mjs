import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { engine as stableEngine } from '../desktop-stable/engine-pin.mjs';
import { complete } from '../desktop-stable/licences.mjs';
import { assertLicences } from './audit.mjs';
import { engine } from './engine-pin.mjs';

test('an app without the licences of its engine is never signed', () => {
  const archive = (js) => {
    const list = JSON.stringify({
      '/assets/licences.js': {
        file: 'assets/licences.js',
        type: 'text/javascript; charset=utf-8',
      },
    });
    const files = { 'list.json': [list, 0], js: [js, Buffer.byteLength(list)] };
    const entry = ([text, offset]) => ({
      size: Buffer.byteLength(text),
      offset: String(offset),
    });
    const header = JSON.stringify({
      files: {
        dist: {
          files: {
            pages: {
              files: {
                'list.json': entry(files['list.json']),
                assets: { files: { 'licences.js': entry(files.js) } },
              },
            },
          },
        },
      },
    });
    const length = Buffer.byteLength(header);
    const padded = Math.ceil(length / 4) * 4;
    const start = Buffer.alloc(16 + padded);
    [4, padded + 8, padded + 4, length].forEach((value, index) =>
      start.writeUInt32LE(value, index * 4)
    );
    start.write(header, 16);
    return Buffer.concat([start, Buffer.from(list + js)]);
  };
  const page = `export default ${JSON.stringify(
    'Open-source licences in Tuturuuu\nPrograms in this app:\nexample\n'
  )};\n`;
  const whole = archive(complete(page));
  assert.equal(engine.sha256, stableEngine.sha256);
  assertLicences(whole);
  assert.throws(
    () => assertLicences(archive(page)),
    /Missing engine licences/u
  );
  // The texts belong to one engine.
  assert.throws(() => assertLicences(whole, 'f'.repeat(64)));
  // They go in once the page is made, and before the app is packed.
  const steps = readFileSync(
    new URL('./build.sh', import.meta.url),
    'utf8'
  ).split('\n');
  const at = [
    'build:pages',
    'desktop-stable/licences.mjs',
    'electron-builder ',
  ];
  const found = at.map((text) => steps.findIndex((one) => one.includes(text)));
  assert.ok(!found.includes(-1));
  assert.deepEqual(
    found,
    found.toSorted((a, b) => a - b)
  );
});
