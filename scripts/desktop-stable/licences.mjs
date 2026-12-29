import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { engine } from './engine-pin.mjs';

export const noticeHash =
  '6eb5da7464951759a28385e45087b0d53dab5edbae4fc99da7bcfe5009969efc';
const sectionHash =
  'a9880b4a94618ec91da664cab2fc169b800ef812971e75f185a32b6795599359';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const title = 'Open-source notices for Lumen ';
const programs = 'Programs in this app:\n';
const address = 'https://tuturuuu.com/desktop/download/1.1.0/';
const entry =
  programs +
  'Lumen’s engine, SHA-256 before signing ' +
  engine.sha256 +
  '\nFFmpeg source: ' +
  address +
  'ffmpeg-source.tar.gz\nWebKit source index: ' +
  address +
  'webkit-source.json\nSource for Electron’s LGPL and MPL parts (Blink, libusb, Hunspell, Eigen, Symphonia, NSPR, url_parse): ' +
  address +
  'blink-source.json\n';
const line = '='.repeat(78);
const moduleFor = (text) => 'export default ' + JSON.stringify(text) + ';\n';
function contents(js) {
  const value = JSON.parse(js.slice('export default '.length, -2));
  assert.equal(typeof value, 'string');
  assert.ok(js === moduleFor(value), 'Unexpected licence module');
  return value;
}
export function checkedText(bytes) {
  assert.ok(
    bytes.length === 1167253 && hash(bytes) === noticeHash,
    'Unexpected Lumen notices'
  );
  const text = bytes.toString('utf8');
  assert.ok(text.startsWith(title + engine.name + '\n') && text.includes(line));
  return text;
}
function addition() {
  const text = checkedText(
    Buffer.from(
      JSON.parse(
        readFileSync(new URL('./lumen-notices.json', import.meta.url), 'utf8')
      )
    )
  );
  // The engine introduction describes the standalone app. Keep the licence groups.
  return (
    '\n' +
    line +
    '\nLumen’s engine, which answers in the app. What follows is its own list.\n' +
    line +
    '\n\n' +
    text.slice(text.indexOf(line))
  );
}
export function complete(js) {
  const original = contents(js);
  assert.ok(
    original.startsWith('Open-source licences in Tuturuuu\n') &&
      original.split(programs).length === 2 &&
      !original.includes('Lumen’s engine, SHA-256') &&
      !original.includes(addition()),
    'Unexpected program list'
  );
  return moduleFor(original.replace(programs, entry) + addition());
}
export function verifyModule(js) {
  const text = contents(js);
  assert.ok(
    text.split(entry).length === 2 && text.endsWith(addition()),
    'Missing engine licences'
  );
  assert.ok(
    complete(
      moduleFor(text.slice(0, -addition().length).replace(entry, programs))
    ) === js,
    'Unexpected licence data'
  );
}
export function verifyArchive(bytes) {
  const start = 8 + bytes.readUInt32LE(4);
  const end = 16 + bytes.readUInt32LE(12);
  assert.ok(end <= start && start < bytes.length);
  const header = JSON.parse(bytes.toString('utf8', 16, end));
  function read(name) {
    const file = name
      .split('/')
      .reduce((parent, key) => parent.files[key], header);
    const at = start + Number(file.offset);
    assert.ok(
      !file.unpacked &&
        !file.link &&
        /^\d+$/u.test(file.offset) &&
        Number.isSafeInteger(at) &&
        at >= start &&
        Number.isSafeInteger(file.size) &&
        file.size > 0 &&
        at + file.size <= bytes.length,
      'Invalid packed licence file'
    );
    return bytes.toString('utf8', at, at + file.size);
  }
  const list = JSON.parse(read('dist/pages/list.json'));
  assert.deepEqual(list['/assets/licences.js'], {
    file: 'assets/licences.js',
    type: 'text/javascript; charset=utf-8',
  });
  verifyModule(read('dist/pages/assets/licences.js'));
}
export function engineSection(data, layout) {
  const matches = layout
    .split(/^\s*Section\s*$/mu)
    .filter(
      (block) =>
        /^\s*sectname __bun\s*$/mu.test(block) &&
        /^\s*segname __BUN\s*$/mu.test(block)
    );
  assert.equal(matches.length, 1, 'Expected one Bun section');
  const offset = Number(/^\s*offset (\d+)\s*$/mu.exec(matches[0])?.[1]);
  const size = Number(/^\s*size (0x[\da-f]+)\s*$/imu.exec(matches[0])?.[1]);
  assert.ok(
    Number.isSafeInteger(offset) &&
      size === 10153679 &&
      offset + size <= data.length,
    'Invalid Bun section'
  );
  const section = data.subarray(offset, offset + size);
  assert.ok(hash(section) === sectionHash, 'Unexpected engine section');
  const begin = section.indexOf(title);
  const end = section.indexOf(0, begin);
  assert.ok(
    begin >= 0 && end > begin && section.lastIndexOf(title) === begin,
    'Missing or duplicate Lumen notices'
  );
  checkedText(section.subarray(begin, end));
}
export function verifyEngine(file) {
  const bytes = readFileSync(file);
  engineSection(
    bytes,
    execFileSync('/usr/bin/otool', ['-l', file], { encoding: 'utf8' })
  );
  return hash(bytes);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const path = 'dist/pages/assets/licences.js';
  writeFileSync(path, complete(readFileSync(path, 'utf8')));
  verifyModule(readFileSync(path, 'utf8'));
}
