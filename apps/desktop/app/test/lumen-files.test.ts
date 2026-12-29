import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { FILE_BYTES } from '../src/main/lumen-data/read-file.ts';
import { fixture, folder, No } from './lumen-data-host.ts';

const POST = 'POST /api/chat-files';
const GOES = 'GET /api/chat-files/goes';
const NAME = 'lumenData.addFiles';
const kept = (change: object = {}) => ({
  original: { id: 'hidden', name: 'hidden', text: true },
  ...{ cut: false, existed: false },
  ...change,
});
const make = (name: string, text: string | Uint8Array = 'words') => {
  const path = join(folder, name);
  writeFileSync(path, text);
  return path;
};
const PNG = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
function files(t: TestContext, ...chosen: string[]) {
  const all = fixture(t);
  mkdirSync(join(folder, 'own'), { recursive: true });
  all.state.chosen = chosen;
  all.state.at[GOES] = () => ({ receivers: [], files: [], reads: true });
  all.state.at[POST] = () => kept();
  return all;
}

test('it asks before anything is read, and sends each file with its name only', async (t) => {
  const { run, steps, questions, told, sent } = files(
    t,
    make('Plan.md', 'one'),
    make('Prices.CSV', 'two')
  );
  assert.deepEqual(await run(NAME), { value: null });
  assert.deepEqual(steps, [
    ...['project', 'GET /api/workspaces', 'open', GOES, 'ask'],
    ...['maySend', GOES, POST, 'maySend', GOES, POST],
  ]);
  assert.match(questions[0]?.message ?? '', /Add 2 files to “Example”/);
  // A model on this computer may read it, so it never says that none does.
  const said = questions[0]?.detail ?? '';
  assert.match(said, /Their text stays on this Mac for now/);
  assert.match(said, /An AI model on this Mac can read it if/);
  assert.deepEqual(
    sent.map(({ name, data }) => [
      name,
      Buffer.from(data, 'base64').toString(),
    ]),
    [
      ['Plan.md', 'one'],
      ['Prices.CSV', 'two'],
    ]
  );
  assert.ok(!JSON.stringify(sent).includes(folder));
  assert.deepEqual(told, []);
});

test('it names a service that gets text from new files', async (t) => {
  const { run, state, questions } = files(t, make('a.txt'));
  state.at[GOES] = () => ({
    receivers: [{ label: 'Demo Search', place: 'cloud', uses: ['search'] }],
  });
  await run(NAME);
  const said = questions[0]?.detail ?? '';
  assert.match(said, /Text from them can also go to Demo Search \(online\)/);
  assert.match(said, /An AI model on this Mac can read it if/);
  assert.doesNotMatch(said, /stays on this Mac/);
  // Who gets them isn't known, so nothing is asked and nothing is added.
  state.at[GOES] = () => ({ receivers: 'hidden' });
  assert.deepEqual(await run(NAME), { code: 'bad_answer' });
  assert.equal(questions.length, 1);
});

test('a no, a closed window and too many files send nothing', async (t) => {
  const { run, state, sent } = files(t, make('a.txt'));
  state.yes = false;
  assert.deepEqual(await run(NAME), { code: 'cancelled' });
  state.yes = true;
  state.chosen = null;
  assert.deepEqual(await run(NAME), { code: 'cancelled' });
  state.chosen = [];
  assert.deepEqual(await run(NAME), { code: 'cancelled' });
  state.chosen = Array.from({ length: 51 }, () => join(folder, 'a.txt'));
  assert.deepEqual(await run(NAME), { code: 'too_many' });
  assert.deepEqual(sent, []);
});

test('it leaves out what is no such file, and says which and why', async (t) => {
  const large = make('large.pdf');
  truncateSync(large, FILE_BYTES + 1);
  mkdirSync(join(folder, 'folder.txt'));
  const { run, sent, told, state } = files(t);
  const secret = join(folder, 'own', 'saved.json');
  writeFileSync(secret, 'fake');
  const link = join(folder, 'link.json');
  symlinkSync(secret, link);
  state.chosen = [
    ...[make('run.sh'), make('film.mp4'), make('empty.txt', ''), large],
    ...[join(folder, 'folder.txt'), join(folder, 'gone.txt'), secret, link],
    make('good.txt'),
  ];
  assert.deepEqual(await run(NAME), { code: 'told' });
  assert.deepEqual(
    sent.map(({ name }) => name),
    ['good.txt']
  );
  assert.equal(told[0]?.message, '1 file was added');
  const said = told[0]?.detail ?? '';
  for (const line of [
    'run.sh: this kind of file can’t be added',
    'film.mp4: this kind of file can’t be added',
    'empty.txt: it’s empty',
    'large.pdf: it’s larger than 20 MB',
    'folder.txt: this kind of file can’t be added',
    'gone.txt: it couldn’t be read',
    'saved.json: it belongs to Tuturuuu itself',
    'link.json: it belongs to Tuturuuu itself',
  ])
    assert.ok(said.includes(line), line);
  assert.ok(!said.includes(folder));
});

test('one file that the engine can’t read doesn’t stop the others', async (t) => {
  const { run, state, told } = files(
    t,
    make('old.docx', 'PK\x03\x04'),
    make('same.txt'),
    make('long.txt'),
    make('scan.png', PNG),
    make('b.txt')
  );
  const answers = [
    new No(415, 'data_file_old'),
    kept({ existed: true }),
    kept({ cut: true }),
    kept({ original: { text: false } }),
    new No(400, 'data_file_invalid'),
  ];
  state.at[POST] = () => answers.shift();
  assert.deepEqual(await run(NAME), { code: 'told' });
  assert.equal(told[0]?.message, '2 files were added');
  const said = told[0]?.detail ?? '';
  assert.match(said, /1 file was there already/);
  assert.match(said, /old\.docx: save it in a newer format first/);
  assert.match(said, /b\.txt: it couldn’t be read/);
  assert.match(said, /only the beginning[^•]*• long\.txt/i);
  assert.match(said, /no text could be read:\n• scan\.png/);
});

test('it stops at once when the app locks or the engine goes', async (t) => {
  for (const change of ['lock', 'engine'] as const) {
    const { run, state, sent } = files(t, make('a.txt'), make('b.txt'));
    state.at[POST] = () => {
      if (change === 'lock') state.open = false;
      else state.engine = null;
      return kept();
    };
    // The first one may be there, so this is no plain no.
    assert.deepEqual(await run(NAME), { code: 'unknown' });
    assert.equal(sent.length, 1);
    t.mock.restoreAll();
    const before = fixture(t);
    before.state.chosen = [join(folder, 'a.txt')];
    before.state.at[GOES] = () => ({ receivers: [] });
    before.state.at.ask = () => {
      if (change === 'lock') before.state.open = false;
      else before.state.engine = null;
    };
    const code = change === 'lock' ? 'cancelled' : 'offline';
    assert.deepEqual(await before.run(NAME), { code });
    assert.deepEqual(before.sent, []);
    t.mock.restoreAll();
  }
});

test('a no that isn’t about one file ends the whole', async (t) => {
  const { run, state, sent } = files(t, make('a.txt'), make('b.txt'));
  state.at[POST] = () => new No(404, 'workspace_missing');
  assert.deepEqual(await run(NAME), { code: 'workspace_missing' });
  assert.equal(sent.length, 1);
});

test('an error of the engine itself is no no, so nothing more is sent or said', async (t) => {
  const { run, state, sent, told } = files(
    t,
    ...['a.txt', 'b.txt', 'c.txt'].map((name) => make(name))
  );
  const answers = [kept(), new No(502, 'data_media_extract_failed')];
  state.at[POST] = () => answers.shift();
  assert.deepEqual(await run(NAME), { code: 'unknown' });
  assert.equal(sent.length, 2);
  assert.deepEqual(told, []);
});

test('a refused file and another account at once: no more files, and no box', async (t) => {
  for (const change of ['same', 'open', 'here'] as const) {
    const { run, state, sent, told } = files(t, make('a.txt'), make('b.txt'));
    state.at[POST] = () => {
      state[change] = false;
      return new No(415, 'data_file_old');
    };
    assert.deepEqual(await run(NAME), { code: 'unknown' }, change);
    assert.equal(sent.length, 1);
    assert.deepEqual(told, []);
    t.mock.restoreAll();
  }
});

test('nobody new gets the text of a file without a question', async (t) => {
  const nobody = { receivers: [] };
  const cloud = { receivers: [{ label: 'Demo Search', place: 'cloud' }] };
  const paths = [make('a.txt'), make('b.txt'), make('c.txt')];
  // It changes while the person chooses, so the question already says it.
  const early = files(t, ...paths);
  early.state.at.open = () => {
    early.state.at[GOES] = () => cloud;
  };
  assert.deepEqual(await early.run(NAME), { value: null });
  assert.match(early.questions[0]?.detail ?? '', /Demo Search \(online\)/);
  t.mock.restoreAll();
  // While the question is open, and between two files.
  for (const [from, count] of [
    ['ask', 0],
    [POST, 1],
  ] as const) {
    const { run, state, sent, told } = files(t, ...paths);
    state.at[GOES] = () => nobody;
    state.at[from] = () => {
      state.at[GOES] = () => cloud;
      return from === POST ? kept() : undefined;
    };
    assert.deepEqual(await run(NAME), { code: 'told' });
    assert.equal(sent.length, count);
    const said = told[0]?.detail ?? '';
    assert.match(said, /c\.txt: who gets text from this project has just/);
    assert.equal(said.includes('a.txt'), count === 0);
    t.mock.restoreAll();
  }
  // The same service at another place counts as somebody else.
  const moved = files(t, ...paths);
  const answers = ['network', 'cloud'].map((place) => ({
    receivers: [{ label: 'Demo Search', place }],
  }));
  moved.state.at[GOES] = () => answers.shift();
  assert.deepEqual(await moved.run(NAME), { code: 'told' });
  assert.deepEqual(moved.sent, []);
  t.mock.restoreAll();
  // Nobody can say any more who gets it.
  const unsure = files(t, ...paths);
  unsure.state.at.ask = () => {
    unsure.state.at[GOES] = () => new No(500, 'internal_error');
  };
  assert.deepEqual(await unsure.run(NAME), { code: 'internal_error' });
  assert.deepEqual(unsure.sent, []);
});

test('a file that isn’t what its name says stays outside', async (t) => {
  const latin = (text: string) => Buffer.from(text, 'latin1');
  const { run, state, sent, told } = files(t);
  const plain = make('plain.txt');
  const link = join(folder, 'link.csv');
  symlinkSync(plain, link);
  const wrong = [
    make('sound.txt', latin('RIFF\x01\x01\x01\x01WAVE')),
    make('film.md', latin('\x01\x01\x01\x01ftypisom')),
    make('web.csv', latin('\x1a\x45\xdf\xa3webm')),
    make('song.json', latin('ID3\x03')),
    make('picture.txt', PNG),
    make('paper.md', '%PDF-1.7'),
    make('packed.txt', 'PK\x03\x04'),
    make('program.log', latin('\xcf\xfa\xed\xfe\x00')),
    make('words.pdf'),
    make('words.docx'),
    make('words.png'),
    make('words.rtf'),
    link,
  ];
  state.chosen = [...wrong, make('really.jpg', PNG), make('real.pdf', '%PDF-')];
  assert.deepEqual(await run(NAME), { code: 'told' });
  assert.deepEqual(
    sent.map(({ name }) => name),
    ['really.jpg', 'real.pdf']
  );
  const said = told[0]?.detail ?? '';
  assert.match(said, /sound\.txt: its content doesn’t match its name/);
  assert.match(said, /and 5 more/);
});
