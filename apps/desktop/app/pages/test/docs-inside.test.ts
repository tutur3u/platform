import { expect, test } from 'bun:test';
import { addInside } from '../src/ui/office/calls';
import { newDoc } from '../src/ui/routes/docs/text';
import { ownStore } from './own-store';

const BLANK = newDoc().json();
function setUp() {
  const store = ownStore();
  const parent = crypto.randomUUID();
  store.elsewhere('doc', parent, {
    title: 'Top',
    content: BLANK,
    parent: null,
  });
  const add = () => addInside('doc', parent, BLANK);
  const inside = () =>
    [...store.rows.values()]
      .filter((row) => row.parent === parent && row.deleted_at === null)
      .map(({ id }) => id);
  return { ...store, parent, add, inside };
}

test('a lost answer and a second try make one page', async () => {
  const { fate, add, inside } = setUp();
  fate.push('no answer', 'nothing');
  await expect(add()).rejects.toMatchObject({ why: 'unknown' });
  expect(inside()).toHaveLength(1);
  await expect(add()).rejects.toMatchObject({ why: 'failed' });
  const id = await add();
  expect(inside()).toEqual([id]);
  // Asked for once more after an answer, it is another page.
  const other = await add();
  expect(inside()).toEqual([id, other]);
});
test('two presses in a row make one page', async () => {
  const { add, inside } = setUp();
  const [one, two] = await Promise.all([add(), add()]);
  expect(two).toBe(one);
  expect(inside()).toEqual([one]);
});
test('a page from a lost answer that was used or deleted since is left alone', async () => {
  for (const isDeleted of [false, true]) {
    const { rows, fate, add, inside, elsewhere, remove } = setUp();
    fate.push('no answer');
    await expect(add()).rejects.toThrow();
    const [lost = ''] = inside();
    if (isDeleted) remove(lost);
    else elsewhere('doc', lost, { title: 'Written since' });
    const id = await add();
    expect(id).not.toBe(lost);
    expect(inside()).toEqual(isDeleted ? [id] : [lost, id]);
    expect(rows.get(lost)?.title).toBe(isDeleted ? '' : 'Written since');
  }
});
test('each page has a new one of its own', async () => {
  const { rows, fate, add, elsewhere } = setUp();
  fate.push('no answer');
  await expect(add()).rejects.toThrow();
  const other = crypto.randomUUID();
  elsewhere('doc', other, { title: 'Other', content: BLANK, parent: null });
  const id = await addInside('doc', other, BLANK);
  expect(rows.get(id)?.parent).toBe(other);
});
