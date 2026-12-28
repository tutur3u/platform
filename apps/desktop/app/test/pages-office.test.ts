import assert from 'node:assert/strict';
import test from 'node:test';
import {
  areSheetsBlank,
  type BoardElement,
  boardMark,
  newSheets,
  openBoard,
  openSheets,
  openSlides,
  sameSheets,
  takeBoard,
  webLink,
  writeBoard,
  writeSheets,
  writeSlides,
} from '../pages/src/ui/office/forms.ts';
import {
  type Draft,
  LONGEST_WAIT,
  NotKept,
  PAUSE,
  Saver,
  TRY_AGAIN,
} from '../pages/src/ui/office/saver.ts';
import { oneAtATime } from '../pages/src/ui/office/signal.ts';
import {
  setActiveWorksheet,
  setCellSource,
} from '../pages/src/ui/office/sheets/workbook-model.ts';
import { readBoardContent } from '../src/main/this-mac/board-content.ts';
import { cleanText } from '../src/main/this-mac/fields.ts';
import { readSheetContent } from '../src/main/this-mac/sheet-content.ts';
import { readSlidesContent } from '../src/main/this-mac/slides-content.ts';

/** A store that answers only when it is told to. */
function aStore(t: test.TestContext, id?: string, text = '') {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const asked: { add?: string; id?: string; part: Partial<Draft<string>> }[] =
    [];
  const open: { good(): void; bad(error: unknown): void }[] = [];
  const answer = <T>(value: T) =>
    new Promise<T>((good, bad) => {
      open.push({ good: () => good(value), bad });
    });
  const saver = new Saver<string>(
    {
      add(which, part) {
        asked.push({ add: which, part });
        return answer(1);
      },
      change(which, part) {
        asked.push({ id: which, part });
        return answer(1);
      },
      read: () => assert.fail('nothing was changed elsewhere'),
      same: (a, b) => a === b,
      alike: () => assert.fail('nothing was changed elsewhere'),
      isBlank: ({ title, content }) => !title && !content,
    },
    { title: '', content: text },
    id === undefined ? undefined : { id, seen: 1 }
  );
  const settle = async () => {
    for (let n = 0; n < 20; n++) await Promise.resolve();
  };
  const good = async () => {
    const one = open.shift();
    assert.ok(one, 'nothing was asked');
    one.good();
    await settle();
  };
  const bad = async (error: unknown) => {
    const one = open.shift();
    assert.ok(one, 'nothing was asked');
    one.bad(error);
    await settle();
  };
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  return { saver, asked, good, bad, pass, settle };
}

test('it saves once after the last change, and only what changed', async (t) => {
  const { saver, asked, good, pass } = aStore(t, 'a', 'x');
  saver.edit({ content: 'xy' });
  await pass(PAUSE - 1);
  saver.edit({ content: 'xyz' });
  await pass(PAUSE - 1);
  assert.equal(asked.length, 0);
  await pass(1);
  assert.deepEqual(asked, [{ id: 'a', part: { content: 'xyz' } }]);
  assert.equal(saver.isUnsaved(), true, 'not before the store has answered');
  await good();
  assert.equal(saver.isUnsaved(), false);
  saver.edit({ title: 'T' });
  await pass(PAUSE);
  assert.deepEqual(asked[1], { id: 'a', part: { title: 'T' } });
});

test('somebody who never stops is saved all the same', async (t) => {
  const { saver, asked, pass } = aStore(t, 'a');
  for (let ms = 0; ms < LONGEST_WAIT; ms += 500) {
    assert.equal(asked.length, 0);
    saver.edit({ content: `${ms}` });
    await pass(500);
  }
  assert.equal(asked.length, 1);
});

test('what is typed during a save gets its own, and one runs at a time', async (t) => {
  const { saver, asked, good, pass } = aStore(t, 'a');
  saver.edit({ content: '1' });
  await pass(PAUSE);
  saver.edit({ content: '12' });
  await pass(PAUSE * 3);
  assert.equal(asked.length, 1);
  await good();
  assert.equal(saver.isUnsaved(), true);
  await pass(PAUSE);
  assert.deepEqual(asked[1]?.part, { content: '12' });
  await good();
  assert.equal(saver.isUnsaved(), false);
});

test('leaving waits for the running save and for the last letter', async (t) => {
  const { saver, asked, good, pass, settle } = aStore(t, 'a');
  saver.edit({ content: '1' });
  await pass(PAUSE);
  saver.edit({ content: '12' });
  let left: boolean | undefined;
  void saver.flush().then((done) => {
    left = done;
  });
  await settle();
  assert.equal(asked.length, 1);
  await good();
  assert.equal(left, undefined);
  assert.deepEqual(asked[1]?.part, { content: '12' });
  saver.edit({ content: '123' });
  await good();
  assert.equal(left, undefined);
  assert.deepEqual(asked[2]?.part, { content: '123' });
  await good();
  assert.equal(left, true);
  await pass(60_000);
  assert.equal(asked.length, 3);
});

test('a new item is added once, and a blank one never', async (t) => {
  const { saver, asked, good, pass } = aStore(t);
  assert.equal(await saver.flush(), true);
  saver.edit({ content: 'a' });
  saver.edit({ content: '' });
  await pass(PAUSE * 10);
  assert.equal(asked.length, 0);
  saver.edit({ content: 'a' });
  await pass(PAUSE);
  saver.edit({ content: 'ab', title: 'T' });
  await good();
  const { id } = saver.get();
  assert.match(id ?? '', /^[0-9a-f-]{36}$/);
  await pass(PAUSE);
  assert.deepEqual(asked, [
    { add: id, part: { title: '', content: 'a' } },
    { id, part: { title: 'T', content: 'ab' } },
  ]);
});

test('a blank item that was saved before can be emptied', async (t) => {
  const { saver, asked, pass } = aStore(t, 'a', 'x');
  saver.edit({ content: '' });
  await pass(PAUSE);
  assert.deepEqual(asked, [{ id: 'a', part: { content: '' } }]);
});

test('a failed save says why, keeps the text and tries again', async (t) => {
  const { saver, asked, good, bad, pass } = aStore(t, 'a');
  saver.edit({ content: '1' });
  await pass(PAUSE);
  await bad(new NotKept('disk-full'));
  assert.equal(saver.get().failure?.why, 'disk-full');
  assert.equal(saver.isUnsaved(), true);
  assert.equal(saver.get().draft.content, '1');
  await pass(TRY_AGAIN);
  assert.equal(asked.length, 2);
  await good();
  assert.equal(saver.get().failure, undefined);
  assert.equal(saver.isUnsaved(), false);
});

test('leaving is refused when the store refuses, whatever the error', async (t) => {
  const { saver, bad, pass, asked } = aStore(t, 'a');
  saver.edit({ content: '1' });
  const left = saver.flush();
  await pass(0);
  await bad(new NotKept('not-allowed', 'content'));
  assert.equal(await left, false);
  await pass(TRY_AGAIN * 2);
  assert.equal(asked.length, 1, 'the same text would be refused again');
  const again = saver.flush();
  await pass(0);
  await bad(new Error('something else'));
  assert.equal(await again, false);
  assert.equal(saver.get().failure?.why, 'failed');
});

test('a first save with a lost answer is sent again as it was, then the rest', async (t) => {
  const { saver, asked, good, bad, pass } = aStore(t);
  saver.edit({ content: 'a' });
  await pass(PAUSE);
  await bad(new NotKept('unknown'));
  // Even emptied again, because the store may have the letter.
  saver.edit({ content: '' });
  assert.equal(saver.isUnsaved(), true);
  saver.edit({ content: 'ab' });
  await pass(PAUSE);
  assert.deepEqual(asked[1], asked[0]);
  await bad(new NotKept('failed'));
  await pass(TRY_AGAIN);
  assert.deepEqual(asked[2], asked[0], 'the first doubt stays');
  await good();
  const id = asked[0]?.add;
  assert.deepEqual(asked[3], { id, part: { content: 'ab' } });
  await bad(new NotKept('failed'));
  await pass(TRY_AGAIN);
  assert.deepEqual(
    asked[4],
    { id, part: { title: '', content: 'ab' } },
    'added once, it stays the same item'
  );
  await good();
  assert.equal(saver.get().id, id);
  assert.equal(saver.isUnsaved(), false);
});

test('a first save that was not stored takes the newest text', async (t) => {
  const { saver, asked, good, bad, pass } = aStore(t);
  saver.edit({ content: 'a' });
  await pass(PAUSE);
  await bad(new NotKept('disk-full'));
  saver.edit({ content: 'ab' });
  await pass(PAUSE);
  assert.deepEqual(asked[1], {
    add: asked[0]?.add,
    part: { title: '', content: 'ab' },
  });
  await good();
  assert.equal(asked.length, 2);
});

test('after a lost answer, going back to the old text is saved too', async (t) => {
  const { saver, asked, good, bad, pass } = aStore(t, 'a', 'x');
  saver.edit({ content: 'xy' });
  await pass(PAUSE);
  await bad(new NotKept('unknown'));
  saver.edit({ content: 'x' });
  assert.equal(saver.isUnsaved(), true);
  await pass(PAUSE);
  assert.deepEqual(asked[1], { id: 'a', part: { title: '', content: 'x' } });
  await good();
  assert.equal(saver.isUnsaved(), false);
});

test('a first text that is refused after a lost answer gives way to the newer one', async (t) => {
  const { saver, asked, good, bad, pass } = aStore(t);
  saver.edit({ content: 'too long' });
  await pass(PAUSE);
  await bad(new NotKept('failed'));
  assert.equal(saver.doubtful, asked[0]?.add);
  saver.edit({ content: 'short' });
  await pass(PAUSE);
  assert.deepEqual(asked[1], asked[0]);
  await bad(new NotKept('not-allowed', 'content'));
  assert.equal(saver.doubtful, undefined);
  assert.deepEqual(asked[2], {
    add: asked[0]?.add,
    part: { title: '', content: 'short' },
  });
  await good();
  assert.equal(saver.isUnsaved(), false);
});

test('an item deleted meanwhile becomes a new one, whole', async (t) => {
  const { saver, asked, good, bad, pass } = aStore(t, 'a', 'whole');
  saver.edit({ title: 'T' });
  await pass(PAUSE);
  await bad(new NotKept('not-allowed', 'id'));
  const kept = saver.saveAsNew();
  await pass(0);
  const id = asked[1]?.add;
  assert.ok(id && id !== 'a');
  assert.deepEqual(asked[1]?.part, { title: 'T', content: 'whole' });
  await good();
  assert.equal(await kept, true);
  assert.equal(saver.get().id, id);
});

test('a change taken back is not saved, and a stopped one neither', async (t) => {
  const { saver, asked, pass } = aStore(t, 'a', 'x');
  saver.edit({ content: 'y' });
  saver.edit({ content: 'x' });
  await pass(PAUSE * 10);
  saver.edit({ content: 'z' });
  saver.stop();
  await pass(PAUSE * 10);
  assert.equal(asked.length, 0);
});

test('a stopped one stays quiet, however its last try ends', async (t) => {
  for (const isGood of [true, false]) {
    t.mock.timers.reset();
    const { saver, asked, good, bad, pass } = aStore(t, 'a', 'x');
    saver.edit({ content: 'y' });
    await pass(PAUSE);
    saver.edit({ content: 'yz' });
    saver.stop();
    await (isGood ? good() : bad(new NotKept('disk-full')));
    await pass(TRY_AGAIN * 2);
    assert.equal(asked.length, 1);
  }
});

test('signals in a row lead to one reading at a time, and one more after it', async () => {
  const ends: ((isGood: boolean) => void)[] = [];
  const signal = oneAtATime(
    () =>
      new Promise<void>((good, bad) => {
        ends.push((isGood) => (isGood ? good() : bad(new Error('locked'))));
      })
  );
  const settle = async () => {
    for (let n = 0; n < 20; n++) await Promise.resolve();
  };
  signal();
  signal();
  signal();
  assert.equal(ends.length, 1);
  ends[0]?.(false);
  await settle();
  assert.equal(ends.length, 2, 'also after a reading that failed');
  ends[1]?.(true);
  await settle();
  assert.equal(ends.length, 2);
  signal();
  assert.equal(ends.length, 3);
});

const contentOf = <T>(opened: { is: string; content?: T }): T => {
  assert.equal(opened.is, 'good');
  return opened.content as T;
};

test('what the pages write is what the store takes, and back', () => {
  let book = newSheets('Trang tính 1');
  assert.equal(areSheetsBlank(book), true);
  book = setCellSource(book, book.activeSheetId, { column: 1, row: 1 }, '=A1');
  assert.equal(areSheetsBlank(book), false);
  const sheets = readSheetContent(writeSheets(book), 8_000_000, cleanText);
  assert.deepEqual(contentOf(openSheets(sheets.content)), book);

  const slides = readSlidesContent(writeSlides('# Chào'), 1_000_000, cleanText);
  assert.equal(contentOf(openSlides(slides.content)), '# Chào');

  const element = { id: 'r', type: 'rectangle', x: 0, y: 0 };
  const board = takeBoard(
    [{ ...element, versionNonce: 7, isDeleted: false } as BoardElement],
    '#fff',
    20
  );
  const kept = readBoardContent(writeBoard(board), 10_000_000, cleanText);
  assert.deepEqual(contentOf(openBoard(kept.content)), board);
});

test('looking at another sheet is no change, a letter is one', () => {
  const book = newSheets('1');
  const two = {
    ...book,
    sheets: [...book.sheets, { ...book.sheets[0]!, id: 'b' }],
  };
  assert.equal(sameSheets(two, setActiveWorksheet(two, 'b')), true);
  const typed = setCellSource(two, 'b', { column: 0, row: 0 }, 'x');
  assert.equal(sameSheets(two, typed), false);
  assert.equal(setCellSource(two, 'b', { column: 0, row: 0 }, ''), two);
});

test('a board opens web pages and nothing else', () => {
  assert.equal(
    webLink('https://example.com/a?b=1'),
    'https://example.com/a?b=1'
  );
  assert.equal(webLink(' example.com '), 'https://example.com/');
  for (const link of [
    'javascript:alert(1)',
    ' JaVaScRiPt:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,x',
    'file:///etc/hosts',
    'tuturuuu-pages://app/',
    'tuturuuu:open',
    '#place',
    '',
    null,
    5,
  ])
    assert.equal(webLink(link), null, String(link));
});

test('a content of a newer app is told from a broken one', () => {
  for (const open of [openSheets, openSlides, openBoard]) {
    assert.deepEqual(open('{"format":2}'), { is: 'newer' });
    for (const text of ['', '5', 'null', '{}', '{"format":1}', '{"format":0}'])
      assert.deepEqual(open(text), { is: 'broken' }, text);
  }
});

test('a board changed in place is seen, and the copy stays as it was', () => {
  const elements = [1, 2, 3].map((versionNonce) => ({
    id: `e${versionNonce}`,
    type: 'rectangle',
    versionNonce,
    isDeleted: false,
  }));
  const board = takeBoard(elements, '#fff', null);
  const mark = () => boardMark(elements, '#fff', null);
  assert.equal(mark(), board.mark);
  elements[1]!.versionNonce = 9;
  assert.notEqual(mark(), board.mark);
  assert.equal(board.elements[1]?.versionNonce, 2);
  elements[1]!.versionNonce = 2;
  elements[2]!.isDeleted = true;
  assert.notEqual(mark(), board.mark);
  assert.equal(takeBoard(elements, '#fff', null).elements.length, 2);
  elements[2]!.isDeleted = false;
  elements.reverse();
  assert.notEqual(mark(), board.mark, 'the order of the layers');
  elements.reverse();
  assert.notEqual(boardMark(elements, '#000', null), board.mark);
  assert.notEqual(boardMark(elements, '#fff', 20), board.mark);
});
