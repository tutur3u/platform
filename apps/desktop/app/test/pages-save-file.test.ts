import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import {
  createSaveFile,
  MOST_BYTES,
  type SavePage,
  suggestedName,
} from '../src/main/pages/save-file.ts';

const root = mkdtempSync(join(tmpdir(), 'save-file-'));
after(() => rmSync(root, { recursive: true, force: true }));
let folder = '';
let turn = 0;
beforeEach(() => {
  folder = join(root, String(turn++));
  mkdirSync(folder);
});

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1,
]);
const here: SavePage = { wasClicked: () => true, isCurrent: () => true };
const file = (change: object = {}) => ({
  name: 'QR',
  kind: 'png',
  bytes: PNG,
  ...change,
});
function saver(path: string | null = join(folder, 'QR.png')) {
  const asked: { name: string; extensions: string[] }[] = [];
  const save = createSaveFile({
    async choose(name, extensions) {
      asked.push({ name, extensions });
      return path;
    },
  });
  return { save, asked };
}
const code = (
  answer: Awaited<ReturnType<ReturnType<typeof createSaveFile>>>
) => (answer.ok ? answer.value : answer.code);

test('saves the bytes, leaves nothing beside them and tells no path', async () => {
  const { save, asked } = saver();
  assert.deepEqual(await save(here, file()), { ok: true, value: 'saved' });
  assert.deepEqual(asked, [{ name: 'QR.png', extensions: ['png'] }]);
  assert.deepEqual(readdirSync(folder), ['QR.png']);
  assert.deepEqual(new Uint8Array(readFileSync(join(folder, 'QR.png'))), PNG);
});

test('replaces a file that the person agreed to replace, and not what a link points at', async () => {
  const other = join(folder, 'other.png');
  writeFileSync(other, 'stays');
  symlinkSync(other, join(folder, 'QR.png'));
  assert.equal(code(await saver().save(here, file())), 'saved');
  assert.equal(readFileSync(other, 'utf8'), 'stays');
  assert.deepEqual(new Uint8Array(readFileSync(join(folder, 'QR.png'))), PNG);
});

test('writes nothing when the person closes the window', async () => {
  assert.equal(code(await saver(null).save(here, file())), 'cancelled');
  assert.deepEqual(readdirSync(folder), []);
});

test('refuses anything but the three fields, before it asks', async () => {
  const { save, asked } = saver();
  for (const wrong of [
    null,
    'text',
    [],
    { name: 'QR', kind: 'png' },
    file({ path: '/tmp/x' }),
    file({ [Symbol('more')]: 1 }),
    file({ name: 7 }),
    file({ name: 'x'.repeat(1_001) }),
    file({ kind: 'command' }),
    file({ kind: '__proto__' }),
    file({ kind: 'constructor' }),
    file({ bytes: [...PNG] }),
    file({ bytes: 'text' }),
    file({ kind: 'jpg' }),
    file({ kind: 'webp' }),
    file({ kind: 'md' }),
    file({ kind: 'vcf', bytes: Uint8Array.from([65, 0, 66]) }),
  ])
    assert.equal(code(await save(here, wrong)), 'invalid_request');
  const large = new Uint8Array(MOST_BYTES + 1);
  large.set(PNG);
  assert.equal(code(await save(here, file({ bytes: large }))), 'too_large');
  assert.deepEqual(asked, []);
});

test('takes each kind that it names', async () => {
  const text = new TextEncoder().encode('Chào\n');
  const webp = new TextEncoder().encode('RIFF0000WEBPVP8 ');
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
  for (const [kind, bytes] of [
    ['md', text],
    ['vcf', text],
    ['json', text],
    ['webp', webp],
    ['jpg', jpg],
  ] as const) {
    const { save } = saver(join(folder, `a.${kind}`));
    assert.equal(code(await save(here, file({ kind, bytes }))), 'saved');
  }
  assert.equal(
    code(
      await saver(join(folder, 'b.JPEG')).save(
        here,
        file({ kind: 'jpg', bytes: jpg })
      )
    ),
    'saved'
  );
});

test('asks only after a real press', async () => {
  const { save, asked } = saver();
  assert.equal(
    code(await save({ ...here, wasClicked: () => false }, file())),
    'not_clicked'
  );
  assert.deepEqual(asked, []);
});

test('asks once at a time, and again afterwards', async () => {
  let close: (path: string | null) => void = () => {};
  let asked = 0;
  const save = createSaveFile({
    choose: () => {
      asked++;
      return new Promise((resolve) => {
        close = resolve;
      });
    },
  });
  const first = save(here, file());
  // Refused at once. A second window would wait for the person.
  const waits = new Promise<'waits'>((resolve) =>
    setImmediate(resolve, 'waits')
  );
  const second = await Promise.race([save(here, file()), waits]);
  assert.equal(second === 'waits' ? second : code(second), 'busy');
  assert.equal(asked, 1);
  close(null);
  assert.equal(code(await first), 'cancelled');
  const next = save(here, file());
  assert.equal(asked, 2);
  close(join(folder, 'QR.png'));
  assert.equal(code(await next), 'saved');
});

test('writes nothing for a page that is gone, before or after the question', async () => {
  const { save, asked } = saver();
  assert.deepEqual(await save({ ...here, isCurrent: () => false }, file()), {
    ok: false,
    status: 0,
    code: 'cancelled',
  });
  assert.deepEqual(asked, []);
  let looks = 0;
  assert.deepEqual(
    await save({ ...here, isCurrent: () => looks++ === 0 }, file()),
    { ok: false, status: 0, code: 'cancelled' }
  );
  assert.equal(asked.length, 1);
  assert.deepEqual(readdirSync(folder), []);
});

test('refuses another ending instead of changing the name', async () => {
  for (const name of ['run.command', 'QR', 'QR.png.sh']) {
    assert.equal(
      code(await saver(join(folder, name)).save(here, file())),
      'wrong_ending'
    );
  }
  assert.deepEqual(readdirSync(folder), []);
});

test('a failure leaves what was there, nothing beside it and no path in the answer', async () => {
  mkdirSync(join(folder, 'QR.png'));
  const failed = await saver().save(here, file());
  assert.deepEqual(failed, { ok: false, status: 0, code: 'failed' });
  assert.deepEqual(readdirSync(folder), ['QR.png']);
  assert.equal(
    code(await saver(join(folder, 'none', 'QR.png')).save(here, file())),
    'failed'
  );
  const { save } = {
    save: createSaveFile({ choose: () => Promise.reject(new Error(folder)) }),
  };
  assert.equal(code(await save(here, file())), 'failed');
  assert.equal(
    code(await save(here, file())),
    'failed',
    'and the next one may ask again'
  );
});

test('a name is only a suggestion', () => {
  const named = (name: string) => suggestedName(name, 'png');
  assert.equal(named('QR.PNG'), 'QR.png');
  assert.equal(named('../../.ssh/key'), 'ssh key.png');
  assert.equal(named('...'), 'Tuturuuu.png');
  assert.equal(named(''), 'Tuturuuu.png');
  assert.equal(named('a:b\\c\nd\u0000e'), 'a b c d e.png');
  assert.equal(named('gpj\u202egnp'), 'gpj gnp.png');
  assert.equal(named('run.command'), 'run.command.png');
  assert.equal(named('Mã QR của tôi'), 'Mã QR của tôi.png');
  const long = named('ữ'.repeat(900));
  assert.ok(Buffer.byteLength(long) <= 204);
  assert.ok(long.isWellFormed());
  assert.equal(named('😀'.repeat(400)).replace(/😀/gu, ''), '.png');
});
