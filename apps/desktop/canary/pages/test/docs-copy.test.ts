import { expect, test } from 'bun:test';
import { type ItemApp, keeperOf } from '../src/ui/office/calls';
import { Saver } from '../src/ui/office/saver';
import {
  docMark,
  type DocText,
  isDocBlank,
  newDoc,
  openDoc,
  written,
} from '../src/ui/routes/docs/text';
import { ownStore } from './own-store';

const DOCS: ItemApp<DocText> = {
  app: 'docs',
  kind: 'doc',
  list: 'docs',
  longestTitle: 255,
  open: openDoc,
  write: (text) => text.json(),
  same: (a, b) => a === b,
  mark: docMark,
  isBlank: isDocBlank,
};
const text = (words: string) =>
  written(() =>
    JSON.stringify({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: words }] },
      ],
    })
  );

/** A page inside another, open in a window. */
function setUp() {
  const store = ownStore();
  const page = (title: string, parent: string | null = null) => {
    const id = crypto.randomUUID();
    const content = newDoc().json();
    store.elsewhere('doc', id, { title, content, parent });
    return id;
  };
  const top = page('Top');
  const id = page('Page', top);
  const { title, changed_at: seen } = store.rows.get(id)!;
  const saver = new Saver(
    keeperOf(DOCS, { id, parent: top }),
    { title, content: newDoc() },
    { id, seen }
  );
  /** What is typed is refused, and then it is saved as a new one. */
  const saveAsNew = async () => {
    saver.edit({ content: text('Mine') });
    expect(await saver.flush()).toBe(false);
    const isSaved = await saver.saveAsNew();
    return { isSaved, row: store.rows.get(saver.get().id ?? '') };
  };
  return { ...store, page, top, id, saver, saveAsNew };
}

test('the new one lies in the same page as the one changed elsewhere', async () => {
  const { rows, top, id, saver, saveAsNew, elsewhere } = setUp();
  elsewhere('doc', id, { title: 'Theirs' });
  const { isSaved, row } = await saveAsNew();
  expect([isSaved, row?.parent]).toEqual([true, top]);
  expect(row?.id).not.toBe(id);
  expect(rows.get(id)?.title).toBe('Theirs');
  // Also the second time, from the new one.
  elsewhere('doc', row!.id, { title: 'Theirs again' });
  saver.edit({ content: text('Mine again') });
  expect(await saver.flush()).toBe(false);
  expect(await saver.saveAsNew()).toBe(true);
  expect(rows.get(saver.get().id!)?.parent).toBe(top);
});
test('it goes to where the page is by now', async () => {
  const { page, id, saveAsNew, elsewhere } = setUp();
  const other = page('Other');
  elsewhere('doc', id, { title: 'Theirs', parent: other });
  expect((await saveAsNew()).row?.parent).toBe(other);
});
test('a deleted page is saved again in the same place, or at the top without it', async () => {
  for (const isTopGone of [false, true]) {
    const { rows, top, id, remove, saveAsNew } = setUp();
    remove(id);
    if (isTopGone) remove(top);
    const { isSaved, row } = await saveAsNew();
    expect([isSaved, row?.parent]).toEqual([true, isTopGone ? null : top]);
    expect(rows.size).toBe(3);
  }
  // Gone for good.
  const { rows, top, id, saveAsNew } = setUp();
  rows.delete(id);
  expect((await saveAsNew()).row?.parent).toBe(top);
});
test('a lost answer makes no second one', async () => {
  const { rows, fate, top, id, saver, elsewhere } = setUp();
  elsewhere('doc', id, { title: 'Theirs' });
  saver.edit({ content: text('Mine') });
  expect(await saver.flush()).toBe(false);
  fate.push('no answer');
  expect(await saver.saveAsNew()).toBe(false);
  expect(await saver.flush()).toBe(true);
  expect(rows.size).toBe(3);
  expect(rows.get(saver.get().id!)?.parent).toBe(top);
});
test('a new document still begins at the top, without a look at the store', async () => {
  const { rows, asked } = ownStore();
  const saver = new Saver(keeperOf(DOCS), { title: '', content: newDoc() });
  saver.edit({ title: 'New' });
  expect(await saver.flush()).toBe(true);
  expect(rows.get(saver.get().id!)?.parent).toBe(null);
  expect(asked).toEqual(['add']);
});
