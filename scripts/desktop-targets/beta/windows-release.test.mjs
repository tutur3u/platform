import assert from 'node:assert/strict';
import test from 'node:test';
import { CHANGES } from '../../../apps/desktop/app/src/shared/news/changes.ts';
import { EARLIER } from '../../../apps/desktop/app/src/shared/news/earlier.ts';
import { newsFor } from '../../desktop-stable/changes.mjs';
import { RELEASE } from '../../desktop-stable/contract.mjs';
import {
  MAC_ONLY,
  forThisComputer,
  namesMac,
  withoutMacNotes,
} from './mac-notes.mjs';
import { checkRelease } from './windows-release.mjs';

const { version } = RELEASE;
const { own, kept: ofTheSource } = newsFor(version);
const kept = ofTheSource.filter((id) => !MAC_ONLY.includes(id));
/** All of this release, with the words that the source of the app has. */
const whole = [
  ...own,
  ...ofTheSource.map((wanted) =>
    [...CHANGES, ...EARLIER].find(({ id }) => id === wanted)
  ),
];
const helps = own.filter(({ id }) => !MAC_ONLY.includes(id));
const list = (notes) =>
  `import type { Change } from './entries.ts';\n\nexport const CHANGES: readonly Change[] = ${JSON.stringify(notes, null, 2)};\n`;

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
const OTHER = { en: 'Notes has a page.', vi: 'Ghi chú có trang riêng.' };
const right = [
  ...helps.map(({ id, text }) => ({
    id,
    text: { en: forThisComputer(text.en), vi: forThisComputer(text.vi) },
  })),
  ...kept.map((id) => ({ id, text: OTHER })),
];
const FILES = ['changes', 'built', 'earlier'];
const app = (more = {}) =>
  pack({
    'package.json': JSON.stringify({ version }),
    'dist/shared/news/changes.js': `export const CHANGES = ${JSON.stringify(right)};`,
    'dist/shared/news/built.js': `export const BUILT = [{ "version": "${version}", "changes": ${JSON.stringify(right, null, 4)} }];`,
    'dist/shared/news/earlier.js': `export const EARLIER = [{ id: 'old-one', text: { en: 'It’s new', vi: 'M\\u1edbi' } }];`,
    ...more,
  });
const withNotes = (name, notes) =>
  app({ [`dist/shared/news/${name}.js`]: `[${JSON.stringify(notes)}]` });

test('Leaves out every note for the Mac and keeps every other one', () => {
  assert.ok(!whole.includes(undefined), 'The source lacks a note');
  const { source, left } = withoutMacNotes(list(whole));
  assert.deepEqual(left.map(({ id }) => id).toSorted(), MAC_ONLY.toSorted());
  for (const id of MAC_ONLY) assert.ok(!source.includes(id), id);
  const rest = whole.filter(({ id }) => !MAC_ONLY.includes(id));
  assert.equal(rest.length, whole.length - MAC_ONLY.length);
  assert.equal(source, forThisComputer(list(rest)));
  const harmless = {
    id: 'import',
    text: { en: 'Import files created with version 1.0.', vi: OTHER.vi },
  };
  assert.deepEqual(withoutMacNotes(list([harmless])), {
    source: list([harmless]),
    left: [],
  });
  const onlyLeft = own.filter(({ id }) => MAC_ONLY.includes(id));
  assert.throws(() => withoutMacNotes(list(onlyLeft)), /No news left/u);
  assert.throws(() => withoutMacNotes('export {};'), /Unknown form/u);
});

// When this fails, a new note tells about the Mac. Write it for every system,
// or add its id to MAC_ONLY.
test('No other note of this release names the Mac', () => {
  for (const { id, text } of whole.filter(({ id }) => !MAC_ONLY.includes(id)))
    for (const words of Object.values(text))
      assert.ok(!namesMac(forThisComputer(words)), id);
  const planted = [
    { en: 'Open it in the Finder.', vi: OTHER.vi },
    { en: OTHER.en, vi: 'Chuyển vào thư mục Ứng dụng.' },
  ];
  for (const text of planted)
    assert.throws(
      () => withoutMacNotes(list([...own, { id: 'new-one', text }])),
      /names the Mac: new-one/u
    );
});

test('Reads the version and the notes of the installed app', () => {
  const count = { changes: right.length, built: right.length, earlier: 1 };
  assert.deepEqual(checkRelease(app()), { version, count });
  // A text outside the notes is none of its business.
  const pages = { 'dist/pages/main.js': JSON.stringify(own) };
  assert.deepEqual(checkRelease(app(pages)).count, count);
});

test('Checks every file of the notes by itself', () => {
  for (const name of FILES) {
    const refuses = (notes, reason) =>
      assert.throws(
        () => checkRelease(withNotes(name, notes)),
        (error) =>
          error.message.startsWith(reason) &&
          error.message.includes(`/${name}.js`)
      );
    refuses([], 'No release notes');
    for (const text of [
      { en: 'A' },
      { vi: 'A' },
      { en: '', vi: '' },
      { en: 'A', vi: ' ' },
    ])
      refuses([...right, { id: 'x', text }], 'A release note without both');
    for (const text of [
      { ...OTHER, en: 'If macOS runs it, it offers to move.' },
      { ...OTHER, vi: 'Chuyển vào th\u01b0 mục Ứng dụng.' },
    ])
      refuses([...right, { id: 'x', text }], 'A release note about the Mac');
  }
});

test('This release has to have its own notes, in its own words', () => {
  for (const name of ['changes', 'built']) {
    const refuses = (notes, reason) =>
      assert.throws(() => checkRelease(withNotes(name, notes)), reason);
    refuses(right.slice(1), /Other release notes/u);
    refuses([...right, { id: 'x', text: OTHER }], /Other release notes/u);
    for (const id of MAC_ONLY)
      refuses([...right, { id, text: OTHER }], /Other release notes/u);
    refuses(
      [{ ...right[0], text: OTHER }, ...right.slice(1)],
      /Other words: .*v112-research-export en/u
    );
  }
});
