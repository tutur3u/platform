import { describe, expect, test } from 'bun:test';
import { sideListOf } from '../../src/main/side/check';
import { stillShown } from '../src/ui/app/side';
import { docsInSide } from '../src/ui/routes/docs/side-list';
import { treeOf } from '../src/ui/routes/docs/tree';

const t = ((key: string) => key) as Parameters<typeof docsInSide>[1];
const leaf = (id: string, parent: string | null) => ({
  id,
  title: `Page ${id}`,
  line: '',
  parent,
  position: 0,
  changed_at: 0,
});
/** A chain of pages, each inside the one before, all unfolded. */
const chain = Array.from({ length: 8 }, (_, at) =>
  leaf(`${at}`, at ? `${at - 1}` : null)
);
const given = { isFault: false, answers: '', clears: 0 };

describe('the list of Docs in the shared sidebar', () => {
  const rows = treeOf(chain, new Set(chain.map(({ id }) => id)));

  test('a tree the main process takes, no deeper than it allows', () => {
    const list = docsInSide({ ...given, rows, selected: '7' }, t);
    const all = list.groups[0]!.rows;
    expect(all.map(({ depth }) => depth)).toEqual([0, 1, 2, 3, 4, 5, 5, 5]);
    expect(all.map(({ menu }) => menu).slice(0, 2)).toEqual(['page', 'inside']);
    expect(list.menus!.inside!.map(({ id }) => id)).toEqual([
      'new-inside',
      'move-to-top',
    ]);
    expect(all[0]!.isFolded).toBe(false);
    expect(all[7]!.isFolded).toBeUndefined();
    expect(sideListOf(list, 'docs')).not.toBeNull();
  });

  test('the first 2,000 rows with a note, and no row that was left out', () => {
    const many = treeOf(
      Array.from({ length: 2_001 }, (_, at) => leaf(`p${at}`, null)),
      new Set()
    );
    const left = many.at(-1)!.id;
    const list = docsInSide({ ...given, rows: many, selected: left }, t);
    expect(list.groups[0]!.rows).toHaveLength(2_000);
    expect(list.hint).toBe('docs.first');
    expect(list.selected).toBeUndefined();
    expect(sideListOf(list, 'docs')).not.toBeNull();
  });

  test('the list from before names only a row that it holds', () => {
    const before = docsInSide({ ...given, rows, heard: '8 hits' }, t);
    expect(stillShown(before, '3')).toMatchObject({ selected: '3' });
    expect(stillShown(before, 'new').selected).toBeUndefined();
    expect(stillShown(before, '3').heard).toBeUndefined();
  });

  test('hits have no menu', () => {
    const found = docsInSide({ ...given, answers: 'page', rows }, t);
    expect(found.groups[0]!.rows.every(({ menu }) => !menu)).toBe(true);
  });
});
