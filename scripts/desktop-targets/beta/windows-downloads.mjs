// Run from the staged desktop app after tsc, before packaging.
// The hosted computer has two drives: one for the system, one for the work.
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, parse, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const file = resolve('dist/main/put-file.js');
const MARK = ':Zone.Identifier';
const TEXT = '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://example.com/\r\n';

function folders(t) {
  const { SystemRoot, RUNNER_TEMP } = process.env;
  const system = parse(SystemRoot).root;
  const places = [join(system, 'Users', 'Public'), RUNNER_TEMP].map((place) =>
    mkdtempSync(join(place, 'download-'))
  );
  t.after(() => {
    for (const place of places) rmSync(place, { recursive: true, force: true });
  });
  return places;
}

test('Saves downloads to another drive on Windows', async (t) => {
  assert.equal(process.platform, 'win32');
  assert.ok(!readFileSync(file, 'utf8').includes('child_process'));
  const { placeAt, putFile } = await import(pathToFileURL(file).href);
  const [here, there] = folders(t);
  assert.notEqual(statSync(here).dev, statSync(there).dev);
  const held = join(here, 'download');
  const begin = (text, mark) => {
    rmSync(held, { force: true });
    writeFileSync(held, text);
    if (mark) writeFileSync(held + MARK, mark);
  };

  const path = join(there, 'Báo cáo tháng 1.csv');
  for (const text of ['first', 'second']) {
    // The second one replaces the first, which the person saw there.
    begin(text, TEXT);
    assert.equal(await putFile(held, placeAt(path)), true);
    assert.equal(readFileSync(path, 'utf8'), text);
    assert.equal(readFileSync(path + MARK, 'utf8'), TEXT);
  }

  const plain = join(there, 'plain.txt');
  begin('plain');
  assert.equal(await putFile(held, placeAt(plain)), true);
  assert.equal(readFileSync(plain, 'utf8'), 'plain');
  assert.equal(existsSync(plain + MARK), false);

  for (const seen of [null, 'seen']) {
    const other = join(there, `other ${seen}.txt`);
    if (seen) writeFileSync(other, seen);
    const place = placeAt(other);
    writeFileSync(other, 'of another program');
    begin('new', TEXT);
    assert.equal(await putFile(held, place), false);
    assert.equal(readFileSync(other, 'utf8'), 'of another program');
    assert.equal(readFileSync(held, 'utf8'), 'new');
  }

  rmSync(held);
  await assert.rejects(putFile(held, placeAt(join(there, 'missing.txt'))));
  assert.deepEqual(readdirSync(there).sort(), [
    'Báo cáo tháng 1.csv',
    'other null.txt',
    'other seen.txt',
    'plain.txt',
  ]);
});
