import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkedText,
  complete,
  verifyModule,
  verifyArchive,
  engineSection,
} from './licences.mjs';
import { engine } from './engine.mjs';

function packed(js, file = 'assets/licences.js') {
  const list = Buffer.from(
    JSON.stringify({
      '/assets/licences.js': { file, type: 'text/javascript; charset=utf-8' },
    })
  );
  const files = {
    'list.json': { offset: '0', size: list.length },
    assets: {
      files: {
        'licences.js': {
          offset: String(list.length),
          size: Buffer.byteLength(js),
        },
      },
    },
  };
  const json = Buffer.from(
    JSON.stringify({ files: { dist: { files: { pages: { files } } } } })
  );
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(json.length + 8, 4);
  prefix.writeUInt32LE(json.length, 12);
  return Buffer.concat([prefix, json, list, Buffer.from(js)]);
}
test('the app serves the checked engine notices at the licence address', () => {
  const input =
    'export default ' +
    JSON.stringify(
      'Open-source licences in Tuturuuu\n\nPrograms in this app:\nElectron\n'
    ) +
    ';\n';
  const finished = complete(input);
  assert.ok(
    finished.includes(engine.sha256) &&
      finished.includes('ffmpeg-source.tar.gz')
  );
  verifyArchive(packed(finished));
  assert.throws(() => complete(input.replace('Programs', 'Other')));
  assert.throws(() => complete(finished));
  assert.throws(() =>
    verifyModule(finished.replace(engine.sha256, '0'.repeat(64)))
  );
  assert.throws(() => verifyArchive(packed(input)));
  assert.throws(() => verifyArchive(packed(finished, 'assets/other.js')));
  assert.throws(() => verifyArchive(packed(finished).subarray(0, -1)));
  assert.throws(() => checkedText(Buffer.alloc(1167253)));
});
test('a missing, ambiguous, truncated or different Bun section blocks signing', () => {
  const part =
    'Section\n sectname __bun\n segname __BUN\n size 0x' +
    (10153679).toString(16) +
    '\n offset 0\n';
  for (const layout of ['', part + part, part])
    assert.throws(() => engineSection(Buffer.alloc(0), layout));
  assert.throws(
    () => engineSection(Buffer.alloc(10153679), part),
    /Missing or duplicate Lumen notices/u
  );
});
