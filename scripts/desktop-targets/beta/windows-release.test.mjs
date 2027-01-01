import assert from 'node:assert/strict';
import test from 'node:test';
import { newsFor } from '../../desktop-stable/changes.mjs';
import { RELEASE } from '../../desktop-stable/contract.mjs';
import { isAboutMac, withoutMacNotes } from './mac-notes.mjs';
import { checkRelease } from './windows-release.mjs';

const { version } = RELEASE;
const here = (text) =>
  text
    .replaceAll('this Mac', 'this computer')
    .replaceAll('máy Mac này', 'máy tính này');
const list = (notes) =>
  `import type { Change } from './entries.ts';\n\nexport const CHANGES: readonly Change[] = ${here(JSON.stringify(notes, null, 2))};\n`;

/** An archive as Electron reads it. */
function pack(files) {
  const root = { files: {} };
  const parts = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const bytes = Buffer.from(text);
    const names = path.split('/');
    const name = names.pop();
    let folder = root;
    for (const one of names) folder = folder.files[one] ??= { files: {} };
    folder.files[name] = { size: bytes.length, offset: String(offset) };
    offset += bytes.length;
    parts.push(bytes);
  }
  const header = Buffer.from(JSON.stringify(root));
  const padded = Math.ceil(header.length / 4) * 4;
  const head = Buffer.alloc(16 + padded);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(8 + padded, 4);
  head.writeUInt32LE(4 + padded, 8);
  head.writeUInt32LE(header.length, 12);
  header.copy(head, 16);
  return Buffer.concat([head, ...parts]);
}
const NOTE = { en: 'Notes has a page.', vi: 'Ghi chú có trang riêng.' };
const app = (changes, more = {}) =>
  pack({
    'package.json': JSON.stringify({ version }),
    'dist/shared/news/changes.js': changes,
    'dist/shared/news/earlier.js': `export const EARLIER = [{ text: { en: 'It’s new', vi: 'M\\u1edbi' } }];`,
    'dist/shared/news/built.js': 'export const BUILT = [];',
    'dist/pages/main.js': 'void 0;',
    ...more,
  });
const js = (notes) =>
  `export const CHANGES = ${JSON.stringify(notes.map((text) => ({ text })))};`;

test('Leaves out what only helps on a Mac, in the words of this release', () => {
  const { own } = newsFor(version);
  const { source, left } = withoutMacNotes(list(own));
  assert.deepEqual(
    left.map(({ id }) => id).filter((id) => /^v11[01]-/u.test(id)),
    ['v111-switch-in-place', 'v110-go-back']
  );
  for (const { id, text } of left) {
    assert.ok(!source.includes(id));
    for (const words of Object.values(text)) assert.ok(!source.includes(words));
  }
  // Every other note stays word for word, in its order.
  const kept = own.filter(({ id }) => !left.some((one) => one.id === id));
  assert.equal(source, list(kept));
  assert.ok(kept.some(({ id }) => id === 'v111-home-sign-in'));
});

test('One language is enough to leave a note out', () => {
  const notes = [
    { id: 'kept', text: NOTE },
    { id: 'english', text: { ...NOTE, en: 'Open it in the Finder.' } },
    { id: 'vietnamese', text: { ...NOTE, vi: 'Chuyển vào thư mục Ứng dụng.' } },
  ];
  const { source, left } = withoutMacNotes(list(notes));
  assert.deepEqual(
    left.map(({ id }) => id),
    ['english', 'vietnamese']
  );
  assert.ok(source.includes('"kept"'));
  assert.ok(!isAboutMac('Mở ở trang “Ứng dụng”, mục Storefront.'));
  assert.throws(() => withoutMacNotes(list(notes.slice(1))), /No news left/u);
  assert.throws(() => withoutMacNotes('export {};'), /Unknown form/u);
});

test('Reads the version and both languages of the installed app', () => {
  assert.deepEqual(checkRelease(app(js([NOTE]))), {
    version,
    count: { en: 2, vi: 2 },
  });
  // After staging, macOS already has the name of the system.
  const wrong = {
    en: 'If Windows runs it from a temporary copy, it offers to move.',
    vi: 'Nếu Windows chạy ứng dụng từ một bản sao tạm.',
  };
  for (const language of ['en', 'vi'])
    assert.throws(
      () => checkRelease(app(js([{ ...NOTE, [language]: wrong[language] }]))),
      new RegExp(`about the Mac: .*changes\\.js ${language}`, 'u')
    );
  assert.throws(
    () => checkRelease(app(`export const CHANGES = [{ text: { en: 'A' } }];`)),
    /2 English, 1 Vietnamese/u
  );
});

test('Also finds a left note in the pages, plain or escaped', () => {
  const { text } = newsFor(version).own.find(
    ({ id }) => id === 'v111-switch-in-place'
  );
  const escaped = text.vi.replace(
    /[^\x20-\x7e]/gu,
    (sign) => '\\u' + sign.charCodeAt(0).toString(16).padStart(4, '0')
  );
  for (const words of [text.en, text.vi, escaped])
    assert.throws(
      () =>
        checkRelease(
          app(js([NOTE]), { 'dist/pages/main.js': `a("${words}")` })
        ),
      /Still in the app: v111-switch-in-place/u
    );
});
