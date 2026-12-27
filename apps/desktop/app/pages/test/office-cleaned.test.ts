import { expect, test } from 'bun:test';
import { cleanText } from '../../src/main/this-mac/fields';
import { type ItemApp, keeperOf } from '../src/ui/office/calls';
import {
  asKept,
  newSheets,
  openSheets,
  openSlides,
  sameSheets,
  sheetsMark,
  writeSheets,
  writeSlides,
} from '../src/ui/office/forms';
import { Saver } from '../src/ui/office/saver';
import { setCellSource } from '../src/ui/office/sheets/workbook-model';
import { docMark, openDoc, written } from '../src/ui/routes/docs/text';
import { ownStore } from './own-store';

/** What the store repairs: a sign that nobody sees, a line break of another system and half a character. */
const PASTED = 'Phở\u0007 bò\r\nHuế \ud83d';

test('the page repairs a text as the store does', () => {
  for (let code = 0; code <= 0xffff; code++) {
    const text = `a${String.fromCharCode(code)}b`;
    if (asKept(text) !== cleanText(text))
      throw new Error(`Not alike at ${code}`);
  }
  for (const text of [PASTED, '\r\r\n\n\r', '\ud83d\u0001\ude00', '😀', ''])
    expect(asKept(text)).toBe(cleanText(text));
});

const doc = (text: string) =>
  written(() =>
    JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    })
  );
const book = newSheets('Chi');
const one = <Content>(
  of: Pick<
    ItemApp<Content>,
    'app' | 'kind' | 'list' | 'open' | 'write' | 'same' | 'mark'
  >,
  make: (text: string) => Content
) => ({ of: { ...of, longestTitle: 255, isBlank: () => false }, make });
const DOCS = one(
  {
    app: 'docs',
    kind: 'doc',
    list: 'docs',
    open: openDoc,
    write: (text) => text.json(),
    same: (a, b) => a === b,
    mark: docMark,
  },
  doc
);
const SHEETS = one(
  {
    app: 'sheets',
    kind: 'sheet',
    list: 'sheets',
    open: openSheets,
    write: writeSheets,
    same: sameSheets,
    mark: sheetsMark,
  },
  (text) => setCellSource(book, book.activeSheetId, { column: 0, row: 0 }, text)
);
const SLIDES = one(
  {
    app: 'slides',
    kind: 'slides',
    list: 'presentations',
    open: openSlides,
    write: writeSlides,
    same: (a, b) => a === b,
    mark: asKept,
  },
  (text) => text
);

async function afterLostAnswer<Content>(
  { of, make }: ReturnType<typeof one<Content>>,
  theirs?: string
) {
  const { rows, fate, elsewhere } = ownStore();
  const saver = new Saver(keeperOf(of), { title: '', content: make('First') });
  saver.edit({ title: 'One' });
  expect(await saver.flush()).toBe(true);
  const { id = '' } = saver.get();
  fate.push('no answer');
  saver.edit({ title: PASTED, content: make(PASTED) });
  expect(await saver.flush()).toBe(false);
  if (theirs !== undefined)
    elsewhere(of.kind, id, { content: of.write(make(theirs)) });
  const before = rows.get(id)?.content;
  saver.edit({ content: make('Later') });
  const isSaved = await saver.flush();
  saver.stop();
  expect(rows.size).toBe(1);
  const now = rows.get(id)?.content;
  return { isSaved, why: saver.get().failure?.why, before, now };
}

for (const [name, run] of [
  ['Docs', (theirs?: string) => afterLostAnswer(DOCS, theirs)],
  ['Sheets', (theirs?: string) => afterLostAnswer(SHEETS, theirs)],
  ['Slides', (theirs?: string) => afterLostAnswer(SLIDES, theirs)],
] as const) {
  test(`${name} knows its own text again after the store has repaired it`, async () => {
    const { isSaved, why, now } = await run();
    expect([isSaved, why]).toEqual([true, undefined]);
    expect(now).toContain('Later');
  });
  test(`${name} still never writes over what somebody else wrote`, async () => {
    const { isSaved, why, before, now } = await run('Theirs');
    expect([isSaved, why]).toEqual([false, 'changed']);
    expect(now).toBe(before);
  });
}
