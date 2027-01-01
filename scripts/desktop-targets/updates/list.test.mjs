import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import {
  CHANGE_LINE,
  checkFile,
  choose,
  compareVersions,
  LARGEST_FILE,
  LIST_LINE,
  ListRefused,
  MOST_BYTES,
  readList,
} from './list.mjs';

// All keys are made up here and gone when the test ends.
const pair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const open = publicKey.export({ type: 'spki', format: 'der' });
  return { secret: privateKey, open: open.toString('base64') };
};
const [main, reserve, next, stranger] = [pair(), pair(), pair(), pair()];
const trust = {
  app: 'com.example.app',
  system: 'linux-x64',
  channel: 'stable',
  main: { number: 1, value: main.open },
  reserve: reserve.open,
};
const now = Date.parse('2027-01-10T00:00:00Z');
const release = {
  version: '1.2.0',
  commit: 'a'.repeat(40),
  file: 'App-1.2.0-linux-x64.tar.gz',
  size: 1000,
  sha256: 'b'.repeat(64),
  formats: [1, 2],
  starter: '1.0.0',
};
const base = {
  app: trust.app,
  system: trust.system,
  channel: trust.channel,
  number: 7,
  made: '2027-01-01T00:00:00Z',
  until: '2027-02-15T00:00:00Z',
  release,
};
const signed = (line, text, key) =>
  sign(null, Buffer.from(line + text), key.secret).toString('base64');
function write(changes = {}, { key = main, line = LIST_LINE, change } = {}) {
  const list = JSON.stringify({ ...base, ...changes });
  const file = { list, signature: signed(line, list, key) };
  return Buffer.from(JSON.stringify(change ? { ...file, change } : file));
}
function changeTo(key, number = 2, { by = reserve, line, ...place } = {}) {
  const { app, system, channel } = { ...trust, ...place };
  const text = JSON.stringify({ app, system, channel, number, key: key.open });
  return { text, signature: signed(line ?? CHANGE_LINE, text, by) };
}
const refused = (code, run) =>
  assert.throws(run, (error) => {
    assert.ok(error instanceof ListRefused, String(error));
    assert.equal(error.code, code);
    return true;
  });

test('a signed list is read, and the same one again', () => {
  const first = readList(write(), trust, undefined, now);
  assert.deepEqual(first.list.release, release);
  const again = readList(write(), trust, first.seen, now);
  assert.deepEqual(again.seen, first.seen);
  const later = readList(write({ number: 8 }), trust, first.seen, now);
  assert.equal(later.seen.number, 8);
});

test('a list without the right signature is refused', () => {
  const read = (bytes) => () => readList(bytes, trust, undefined, now);
  refused('signature', read(write({}, { key: stranger })));
  // The reserve key signs no list, and no signature counts for another text.
  refused('signature', read(write({}, { key: reserve })));
  refused('signature', read(write({}, { line: CHANGE_LINE })));
  const file = JSON.parse(write());
  const changed = file.list.replace('1.2.0', '1.3.0');
  refused(
    'signature',
    read(Buffer.from(JSON.stringify({ ...file, list: changed })))
  );
  for (const signature of ['', 'x', undefined, 7])
    assert.throws(
      read(Buffer.from(JSON.stringify({ ...file, signature }))),
      ListRefused
    );
});

test('a broken or strange file is refused', () => {
  const read = (bytes) => () => readList(bytes, trust, undefined, now);
  refused('shape', read(write().subarray(0, 200)));
  refused('shape', read(Buffer.from('null')));
  refused('shape', read(Buffer.from('[]')));
  // Blanks after the end are allowed, so this only reaches the largest size.
  const full = Buffer.alloc(MOST_BYTES, 32);
  write().copy(full);
  read(full)();
  refused('size', read(Buffer.concat([full, Buffer.from(' ')])));
  read(write({ release: { ...release, size: LARGEST_FILE } }))();
  refused('shape', read(write({ more: 1 })));
  refused('shape', read(write({ number: 0 })));
  for (const changes of [
    { version: '1.2' },
    { version: '01.2.0' },
    { commit: 'main' },
    { file: '../1.2.0' },
    { file: 'App-1.2.0/x' },
    { file: 'App-1.1.0-linux-x64.tar.gz' },
    { size: -1 },
    { size: LARGEST_FILE + 1 },
    { file: 'App-11.2.0-linux-x64.tar.gz' },
    { sha256: 'B'.repeat(64) },
    { formats: [] },
    { formats: ['1'] },
    { starter: null },
  ])
    refused('shape', read(write({ release: { ...release, ...changes } })));
});

test('a list for another app, system or channel is refused', () => {
  for (const [name, code] of [
    ['app', 'other-app'],
    ['system', 'other-system'],
    ['channel', 'other-channel'],
  ])
    refused(code, () =>
      readList(write({ [name]: 'other' }), trust, undefined, now)
    );
});

test('an older list and a second list with the same number are refused', () => {
  const { seen } = readList(write(), trust, undefined, now);
  refused('older-list', () => readList(write({ number: 6 }), trust, seen, now));
  refused('two-lists', () =>
    readList(write({ release: { ...release, size: 1001 } }), trust, seen, now)
  );
});

test('an expired list is refused, whatever the clock says', () => {
  const end = Date.parse(base.until);
  readList(write(), trust, undefined, end - 1);
  refused('expired', () => readList(write(), trust, undefined, end));
  // The app has seen a list from March. A clock set back to January doesn't
  // bring a list back that ended in February.
  const march = { made: '2027-03-01T00:00:00Z', until: '2027-04-15T00:00:00Z' };
  const { seen } = readList(write(march), trust, undefined, now);
  refused('expired', () => readList(write({ number: 8 }), trust, seen, now));
  // A clock that is behind doesn't stop a new list.
  readList(write(), trust, undefined, Date.parse('2020-01-01T00:00:00Z'));
  for (const until of ['2027-06-01T00:00:00Z', base.made])
    refused('length', () => readList(write({ until }), trust, undefined, now));
});

test('a list with a higher number never lowers the saved time', () => {
  const late = { made: '2027-01-09T00:00:00Z', until: '2027-03-01T00:00:00Z' };
  const { seen } = readList(write(late), trust, undefined, now);
  const next8 = readList(write({ number: 8 }), trust, seen, now);
  assert.equal(next8.seen.made, Date.parse(late.made));
});

test('what an app remembers counts for its app, system and channel', () => {
  const { seen } = readList(write(), trust, undefined, now);
  for (const name of ['app', 'system', 'channel'])
    refused('other-' + name, () =>
      readList(write({ number: 8 }), trust, { ...seen, [name]: 'other' }, now)
    );
});

test('the reserve key changes the main key once and for good', () => {
  const change = changeTo(next);
  const bytes = write({ number: 8 }, { key: next, change });
  const { seen } = readList(bytes, trust, undefined, now);
  assert.deepEqual(seen.key, { number: 2, value: next.open });
  const read = (file) => () => readList(file, trust, seen, now);
  // From now on the new key is enough, and the old one never counts again.
  read(write({ number: 9 }, { key: next }))();
  refused('signature', read(write({ number: 9 })));
  for (const number of [1, 2])
    refused(
      'signature',
      read(write({ number: 9 }, { change: changeTo(main, number) }))
    );
  const third = { key: stranger, change: changeTo(stranger, 3) };
  const after = read(write({ number: 9 }, third))();
  assert.equal(after.seen.key.number, 3);
  // The change before that one brings the key before it back for nobody.
  refused('signature', () =>
    readList(
      write({ number: 10 }, { key: next, change }),
      trust,
      after.seen,
      now
    )
  );
});

test('a new key starts the numbers and times of the lists afresh', () => {
  const far = {
    number: Number.MAX_SAFE_INTEGER,
    made: '2099-01-01T00:00:00Z',
    until: '2099-02-01T00:00:00Z',
  };
  const { seen } = readList(write(far), trust, undefined, now);
  refused('older-list', () => readList(write({ number: 8 }), trust, seen, now));
  const change = changeTo(next);
  const bytes = write({ number: 8 }, { key: next, change });
  const after = readList(bytes, trust, seen, now).seen;
  assert.equal(after.number, 8);
  assert.equal(after.made, Date.parse(base.made));
  // With the same change once more, the count goes on as usual.
  refused('older-list', () =>
    readList(write({ number: 7 }, { key: next, change }), trust, after, now)
  );
});

test('a newer built-in key counts more than the remembered one', () => {
  const { seen } = readList(write({ number: 50 }), trust, undefined, now);
  const newer = { ...trust, main: { number: 2, value: next.open } };
  refused('signature', () => readList(write({ number: 51 }), newer, seen, now));
  const after = readList(write({ number: 1 }, { key: next }), newer, seen, now);
  assert.equal(after.seen.number, 1);
  assert.deepEqual(after.seen.key, newer.main);
  // With the same number the built-in one counts, too.
  const same = { ...seen, key: { number: 2, value: stranger.open } };
  refused('signature', () =>
    readList(write({ number: 51 }, { key: stranger }), newer, same, now)
  );
  // What came with that other key doesn't hold up our next list.
  const full = { ...same, number: Number.MAX_SAFE_INTEGER, made: 4e12 };
  const ours = readList(write({ number: 2 }, { key: next }), newer, full, now);
  assert.equal(ours.seen.number, 2);
  assert.equal(ours.seen.made, Date.parse(base.made));
  assert.deepEqual(ours.seen.key, newer.main);
  // An app from before the change keeps the newer key that it remembers.
  const kept = readList(
    write({ number: 2 }, { key: next }),
    trust,
    after.seen,
    now
  );
  assert.equal(kept.seen.key.number, 2);
});

test('nobody else can change the main key', () => {
  const read = (change) => () =>
    readList(write({}, { key: next, change }), trust, undefined, now);
  for (const by of [main, next, stranger])
    refused('change-signature', read(changeTo(next, 2, { by })));
  refused('change-signature', read(changeTo(next, 2, { line: LIST_LINE })));
  refused('change-shape', read(changeTo(next, 0)));
  refused('change-shape', read('x'));
});

test('a change of the key counts for its app, system and channel only', () => {
  for (const name of ['app', 'system', 'channel']) {
    const change = changeTo(next, 2, { [name]: 'other' });
    refused('other-' + name, () =>
      readList(write({}, { key: next, change }), trust, undefined, now)
    );
  }
});

test('only a higher version is offered', () => {
  const here = { version: '1.1.1', starter: '1.0.0', format: 2 };
  const pick = (changes, more) =>
    choose({ release: { ...release, ...more } }, { ...here, ...changes }).kind;
  assert.equal(pick(), 'update');
  assert.equal(pick({ version: '1.2.0' }), 'current');
  assert.equal(pick({ version: '1.10.0' }), 'current');
  assert.equal(pick({ refused: ['1.2.0'] }), 'refused');
  assert.equal(pick({ refused: ['1.1.9'] }), 'update');
  assert.equal(pick({ format: 3 }), 'other-data');
  assert.equal(pick({}, { starter: '1.0.1' }), 'installer');
  assert.ok(compareVersions('1.9.0', '1.10.0') < 0);
  assert.ok(compareVersions('2.0.0', '1.99.99') > 0);
});

test('the downloaded file has to be the one in the list', () => {
  const { size, sha256 } = release;
  checkFile(release, { size, sha256 });
  refused('file-size', () => checkFile(release, { size: 999, sha256 }));
  refused('file-sum', () =>
    checkFile(release, { size, sha256: 'c'.repeat(64) })
  );
});
