import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { addDictation, assertDictation } from './dictation.mjs';
import { CANARY } from './rule.mjs';

const root = join(import.meta.dirname, '../..');
const BUILDER = 'apps/desktop/app/packaging/electron-builder.json';
const CONTENTS = 'scripts/desktop-nightly/contents.mjs';
const SPEECH = 'apps/desktop/app/engine/speech';
const onMac = { skip: process.platform !== 'darwin' };
const read = (path) => readFileSync(path, 'utf8');

/** The two files of the source that this step changes, and made-up programs. */
function made(t, { id = CANARY, more = () => {} } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'dictation-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const path of [BUILDER, CONTENTS]) {
    cpSync(join(root, path), join(folder, path));
    const text = read(join(folder, path));
    writeFileSync(
      join(folder, path),
      text.replaceAll('com.tuturuuu.desktop.nightly', id)
    );
  }
  const from = join(folder, 'archive/programs');
  mkdirSync(join(from, 'licenses'), { recursive: true });
  writeFileSync(join(from, 'libone.dylib'), 'one');
  writeFileSync(join(from, 'libtwo.dylib'), 'two');
  writeFileSync(join(from, 'readme.md'), 'not wanted');
  writeFileSync(join(from, 'licenses/ONE'), 'free to use');
  more(from);
  const archive = join(folder, 'programs.tar.gz');
  execFileSync('/usr/bin/tar', [
    '-czf',
    archive,
    '-C',
    join(folder, 'archive'),
    'programs',
  ]);
  const of = (path) => {
    const data = readFileSync(path);
    const digest = createHash('sha256').update(data).digest('hex');
    return { bytes: data.length, digest };
  };
  const list = {
    folder: 'programs',
    artifact: of(archive),
    files: {
      'libone.dylib': of(join(from, 'libone.dylib')),
      'libtwo.dylib': of(join(from, 'libtwo.dylib')),
    },
  };
  return { folder, archive, list };
}

/** As the build does it: the list is a file, named by its checksum. */
function add({ folder, archive, list }, named) {
  const path = join(folder, 'list.json');
  const text = JSON.stringify(list);
  writeFileSync(path, text);
  const sha256 = named ?? createHash('sha256').update(text).digest('hex');
  return addDictation({ folder, archive, list: path, sha256 });
}

test('the programs lie beside the engine, and no other file', onMac, (t) => {
  const { folder, archive, list } = made(t);
  const before = read(join(folder, BUILDER));
  assert.deepEqual(add({ folder, archive, list }), [
    'Contents/Resources/lumen/speech/libone.dylib',
    'Contents/Resources/lumen/speech/libtwo.dylib',
  ]);
  assert.equal(read(join(folder, SPEECH, 'libone.dylib')), 'one');
  assert.equal(
    statSync(join(folder, SPEECH, 'libone.dylib')).mode & 0o777,
    0o755
  );
  assert.equal(existsSync(join(folder, SPEECH, 'readme.md')), false);
  const { extraResources } = JSON.parse(read(join(folder, BUILDER))).mac;
  assert.deepEqual(extraResources[0].filter, [
    'lumen',
    'guardian.cjs',
    'speech/libone.dylib',
    'speech/libtwo.dylib',
    'speech/licenses/ONE',
  ]);
  assert.equal(extraResources.length, 1);
  const contents = read(join(folder, CONTENTS));
  for (const name of ['libone.dylib', 'libtwo.dylib', 'licenses/ONE'])
    assert.ok(contents.includes(`"Contents/Resources/lumen/speech/${name}"`));
  // A second time is refused: by what is packed, and by what lies there.
  const again = () => add({ folder, archive, list });
  assert.throws(again, /Something else is packed/);
  writeFileSync(join(folder, BUILDER), before);
  assert.throws(again, /already/);
});

test('the finished app has the programs that were named, or none', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'dictation-finished-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const place = 'Contents/Resources/lumen/speech';
  const [app, unsigned] = ['signed.app', 'unsigned.app'].map((name) =>
    join(folder, name)
  );
  const put = (one, name, text) => {
    mkdirSync(join(one, place, 'licenses'), { recursive: true });
    writeFileSync(join(one, place, name), text);
  };
  const digestOf = (text) => createHash('sha256').update(text).digest('hex');
  const text = JSON.stringify({
    files: { 'libone.dylib': { bytes: 3, digest: digestOf('one') } },
  });
  const list = join(folder, 'list.json');
  writeFileSync(list, text);
  const named = { app, unsigned, list, sha256: digestOf(text) };
  assert.equal(assertDictation({ app, unsigned }), 0);
  const others = { message: 'Other programs for dictation than were named' };
  assert.throws(() => assertDictation(named), others);

  // A signature changes the file, so its checksum is asked for before that.
  put(app, 'libone.dylib', 'one, signed');
  assert.throws(() => assertDictation(named), others);
  put(unsigned, 'libone.dylib', 'one');
  put(unsigned, 'licenses/ONE', 'free to use');
  assert.equal(assertDictation(named), 1);
  assert.throws(() => assertDictation({ app, unsigned }), others);
  assert.throws(
    () => assertDictation({ ...named, sha256: digestOf('another') }),
    /not the list/
  );

  put(unsigned, 'libone.dylib', 'two');
  assert.throws(() => assertDictation(named), /not the programs/);
  put(unsigned, 'libone.dylib', 'one');
  put(app, 'libtwo.dylib', 'two');
  assert.throws(() => assertDictation(named), others);
});

test('another app, archive or program is refused', onMac, (t) => {
  const nothing = ({ folder }) =>
    assert.equal(existsSync(join(folder, SPEECH)), false);
  const other = made(t, { id: 'com.tuturuuu.desktop.nightly' });
  assert.throws(() => add(other), /no other/);
  nothing(other);

  const unnamed = made(t);
  for (const named of ['0'.repeat(64), '', 'none'])
    assert.throws(() => add(unnamed, named), /not the list/);
  nothing(unnamed);

  const changed = made(t);
  writeFileSync(changed.archive, 'something else');
  assert.throws(() => add(changed), /not the programs/);
  nothing(changed);

  const program = made(t);
  program.list.files['libtwo.dylib'].digest = '0'.repeat(64);
  assert.throws(() => add(program), /not the programs/);
  nothing(program);

  for (const name of ['../libone.dylib', '/libone.dylib', '-C', 'a b']) {
    const odd = made(t);
    odd.list.files[name] = odd.list.files['libone.dylib'];
    assert.throws(() => add(odd), /Unexpected names/, name);
    nothing(odd);
  }

  const link = made(t, {
    more: (from) => symlinkSync('/etc/hosts', join(from, 'licenses/TWO')),
  });
  assert.throws(() => add(link), /other than files/);
  nothing(link);

  const unlicensed = made(t, {
    more: (from) => rmSync(join(from, 'licenses/ONE')),
  });
  assert.throws(() => add(unlicensed), /licences are missing/);
  nothing(unlicensed);
});
