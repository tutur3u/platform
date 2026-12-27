import assert from 'node:assert/strict';
import test from 'node:test';
import {
  asKept,
  boardMark,
  newSheets,
  openBoard,
  openSheets,
  sameSheets,
  sheetsMark,
  takeBoard,
  writeBoard,
  writeSheets,
} from '../pages/src/ui/office/forms.ts';
import {
  type Draft,
  NotKept,
  Saver,
  type Why,
} from '../pages/src/ui/office/saver.ts';
import {
  setActiveWorksheet,
  setCellSource,
} from '../pages/src/ui/office/sheets/workbook-model.ts';
import { cleanText } from '../src/main/this-mac/fields.ts';
import { readSheetContent } from '../src/main/this-mac/sheet-content.ts';

type Row = Draft<string> & { made: number; at: number };

/** A store that numbers its states as the app does, with an item `a` in it unless the page begins a new one. */
function aStore(isNew = false) {
  let clock = 1;
  const rows = new Map<string, Row>();
  const a = { title: '', content: 'one' };
  if (!isNew) rows.set('a', { ...a, made: 1, at: 1 });
  /** For each write to come: whether it is kept, and what the page hears. */
  const fate: { kept: boolean; why: Why }[] = [];
  const asked: string[] = [];
  const write = (name: string, keep: () => number) => {
    asked.push(name);
    const next = fate.shift();
    const at = next?.kept === false ? 0 : keep();
    if (next) throw new NotKept(next.why);
    return at;
  };
  /** Any other window or helper. */
  const elsewhere = (id: string, part: Partial<Draft<string>>) => {
    const old = rows.get(id);
    assert.ok(old);
    rows.set(id, { ...old, ...part, at: ++clock });
  };
  const saver = new Saver<string>(
    {
      add: async (id, draft) =>
        write('add', () => {
          const row = rows.get(id) ?? { ...draft, made: ++clock, at: clock };
          rows.set(id, row);
          return row.made;
        }),
      change: async (id, part, seen) =>
        write('change', () => {
          const old = rows.get(id);
          if (!old) throw new NotKept('not-allowed', 'id');
          if (old.at !== seen) throw new NotKept('changed');
          rows.set(id, { ...old, ...part, at: ++clock });
          return clock;
        }),
      async read(id) {
        asked.push('read');
        const row = rows.get(id);
        if (!row) return null;
        const { title, content, at } = row;
        return {
          seen: at,
          draft: content === 'newer form' ? undefined : { title, content },
        };
      },
      same: (one, two) => one === two,
      alike: (one, two) =>
        one.title === two.title && one.content === two.content,
      isBlank: ({ title, content }) => !title && !content,
    },
    isNew ? { title: '', content: '' } : a,
    isNew ? undefined : { id: 'a', seen: 1 }
  );
  const contents = () => [...rows.values()].map(({ content }) => content);
  return { saver, rows, fate, asked, elsewhere, contents };
}

test('saves in a row follow each other without a look at the store', async () => {
  for (const isNew of [true, false]) {
    const { saver, asked, contents } = aStore(isNew);
    for (const content of ['two', 'three', 'four']) {
      saver.edit({ content });
      assert.equal(await saver.flush(), true);
      assert.deepEqual(contents(), [content]);
    }
    assert.ok(!asked.includes('read'));
  }
});

test('a change made elsewhere is not overwritten, and both can be kept', async () => {
  for (const theirs of ['theirs', 'newer form']) {
    const { saver, rows, elsewhere, contents } = aStore();
    elsewhere('a', { content: theirs });
    saver.edit({ content: 'mine' });
    // Neither the next try nor more typing gets around it.
    for (const content of ['mine', 'mine too']) {
      saver.edit({ content });
      assert.equal(await saver.flush(), false);
      assert.equal(saver.get().failure?.why, 'changed');
      assert.equal(saver.isUnsaved(), true);
      assert.deepEqual(contents(), [theirs]);
    }
    assert.equal(await saver.saveAsNew(), true);
    assert.deepEqual(contents(), [theirs, 'mine too']);
    assert.equal(saver.get().failure, undefined);
    const { id } = saver.get();
    assert.ok(id && id !== 'a');
    saver.edit({ content: 'mine again' });
    assert.equal(await saver.flush(), true);
    assert.equal(rows.get(id)?.content, 'mine again');
  }
});

test('a title changed elsewhere stops a change of the content too', async () => {
  const { saver, rows, elsewhere } = aStore();
  elsewhere('a', { title: 'Theirs' });
  saver.edit({ content: 'mine' });
  assert.equal(await saver.flush(), false);
  assert.equal(saver.get().failure?.why, 'changed');
  assert.equal(rows.get('a')?.content, 'one');
});

test('the same words after another change are no conflict', async () => {
  const { saver, elsewhere, contents } = aStore();
  // For example put into the archive.
  elsewhere('a', {});
  saver.edit({ content: 'mine' });
  assert.equal(await saver.flush(), true);
  assert.deepEqual(contents(), ['mine']);
  // Written elsewhere too, letter for letter.
  elsewhere('a', { content: 'both' });
  saver.edit({ content: 'both' });
  assert.equal(await saver.flush(), true);
  saver.edit({ content: 'after' });
  assert.equal(await saver.flush(), true);
  assert.deepEqual(contents(), ['after']);
});

test('an item that never stands still is given up after a few looks', async () => {
  const { saver, asked, elsewhere } = aStore();
  const { get } = saver;
  elsewhere('a', {});
  saver.watch(() => {
    if (get().saving) elsewhere('a', {});
  });
  saver.edit({ content: 'mine' });
  assert.equal(await saver.flush(), false);
  assert.equal(get().failure?.why, 'changed');
  assert.equal(asked.filter((name) => name === 'change').length, 3);
  saver.stop();
});

test('two lost answers, only the second kept, then the first text again', async () => {
  for (const isNew of [true, false]) {
    const { saver, fate, contents } = aStore(isNew);
    fate.push({ kept: false, why: 'failed' }, { kept: true, why: 'unknown' });
    for (const content of isNew ? ['one', 'two'] : ['two', 'three']) {
      saver.edit({ content });
      assert.equal(await saver.flush(), false);
      assert.equal(saver.isUnsaved(), true);
    }
    saver.edit({ content: 'one' });
    assert.equal(saver.isUnsaved(), true, 'not saved before an answer came');
    assert.equal(await saver.flush(), true);
    assert.equal(saver.isUnsaved(), false);
    assert.deepEqual(contents(), ['one']);
  }
});

test('a change whose answer was lost is known again, and what came on top of it is not', async () => {
  for (const isTouched of [false, true]) {
    const { saver, fate, elsewhere, contents } = aStore();
    fate.push({ kept: true, why: 'unknown' });
    saver.edit({ content: 'two' });
    assert.equal(await saver.flush(), false);
    if (isTouched) elsewhere('a', { content: 'theirs' });
    saver.edit({ content: 'three' });
    assert.equal(await saver.flush(), !isTouched);
    assert.deepEqual(contents(), [isTouched ? 'theirs' : 'three']);
    saver.stop();
  }
});

test('a new item whose first answer was lost and that was changed elsewhere since', async () => {
  const { saver, fate, elsewhere, contents } = aStore(true);
  fate.push({ kept: true, why: 'unknown' });
  saver.edit({ content: 'mine' });
  assert.equal(await saver.flush(), false);
  assert.ok(saver.doubtful);
  elsewhere(saver.doubtful, { content: 'theirs' });
  saver.edit({ content: 'mine too' });
  assert.equal(await saver.flush(), false);
  assert.equal(saver.get().failure?.why, 'changed');
  assert.deepEqual(contents(), ['theirs']);
  saver.stop();
});

test('an item that went away while it was changed elsewhere says so', async () => {
  const { saver, rows } = aStore();
  rows.delete('a');
  saver.edit({ content: 'mine' });
  assert.equal(await saver.flush(), false);
  assert.equal(saver.get().failure?.field, 'id');
  assert.equal(await saver.saveAsNew(), true);
});

const contentOf = <T>(opened: { is: string; content?: T }): T => {
  assert.equal(opened.is, 'good');
  return opened.content as T;
};

test('a content is known again when it comes back from the store', () => {
  const book = newSheets('1');
  const cell = (source: string) =>
    setCellSource(book, book.activeSheetId, { column: 0, row: 0 }, source);
  const one = cell('Huế');
  const back = contentOf(openSheets(writeSheets(one)));
  assert.equal(sameSheets(one, back), false, 'another object');
  assert.equal(sheetsMark(one), sheetsMark(back));
  assert.notEqual(sheetsMark(one), sheetsMark(cell('Huê')));
  const two = {
    ...one,
    sheets: [...one.sheets, { ...one.sheets[0]!, id: 'b' }],
  };
  assert.equal(sheetsMark(two), sheetsMark(setActiveWorksheet(two, 'b')));

  const elements = [
    { id: 'r', type: 'rectangle', versionNonce: 7, isDeleted: false },
  ];
  const board = takeBoard(elements, '#fff', 20);
  assert.equal(contentOf(openBoard(writeBoard(board))).mark, board.mark);
  assert.notEqual(boardMark(elements, '#000', 20), board.mark);
});

test('a pasted text is known again after the store has cleaned it', () => {
  const pasted = [
    'a\r\nb\rc',
    'x\u0000\u0007y\u000b\u007f',
    'z\ud800',
    'tab\tend\n',
  ];
  for (const text of pasted) {
    assert.equal(asKept(text), cleanText(text));
    assert.equal(asKept(asKept(text)), asKept(text));
    const empty = newSheets('1');
    const book = setCellSource(
      empty,
      empty.activeSheetId,
      { column: 0, row: 0 },
      text
    );
    const { content } = readSheetContent(
      writeSheets(book),
      1_000_000,
      cleanText
    );
    assert.equal(sheetsMark(contentOf(openSheets(content))), sheetsMark(book));
  }
});
