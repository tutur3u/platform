import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from './ci-pin.mjs';
import {
  assertListed,
  assertSame,
  complete,
  engineNotices,
} from './licences.mjs';

const moduleOf = (text) => `export default ${JSON.stringify(text)};\n`;
const list =
  'Open-source licences\n\nPrograms in this app:\nbase 2.0.0\n\nMIT\n';

test('the list names the engine and ends in its texts', () => {
  const js = complete(moduleOf(list));
  assertListed(js);
  const text = JSON.parse(js.slice('export default '.length, -2));
  assert.ok(
    text.startsWith(
      `Open-source licences\n\nPrograms in this app:\nbase 2.0.0\nLumen’s engine, SHA-256 before signing ${engine.sha256}\n\nMIT\n`
    )
  );
  assert.match(text, /WebKit/u);
  // Not a second time, and not into something else.
  assert.throws(() => complete(js));
  assert.throws(() => complete(moduleOf('Nothing here\n')));
  assert.throws(() => complete(`${moduleOf(list)} `));
});

test('a list without the engine, or with another one, is refused', () => {
  const js = complete(moduleOf(list));
  for (const wrong of [
    moduleOf(list),
    js.replace(engine.sha256, 'a'.repeat(64)),
    js.replace('WebKit', 'Webkit'),
  ])
    assert.throws(() => assertListed(wrong));
});

test('the program has to hold the same texts', () => {
  const texts = engineNotices();
  const program = Buffer.concat([
    Buffer.from('start'),
    texts,
    Buffer.from('\0end'),
  ]);
  assertSame(program);
  assert.throws(() => assertSame(Buffer.concat([program, program])));
  assert.throws(() => assertSame(Buffer.from('none')));
  const other = Buffer.from(program);
  other[200] ^= 1;
  assert.throws(() => assertSame(other));
  assert.throws(() => engineNotices(Buffer.from('nothing')));
});
