import { describe, expect, test } from 'bun:test';
import { NO_FILTER } from '../src/ui/lib/graph-filter';
import { imageName } from '../src/ui/lib/graph-image';
import { addView, isShown, readViews, type SavedView } from '../src/ui/lib/graph-saved';
import { isPreference } from '../src/preference-key';

const view = (name: string, more: Partial<SavedView> = {}): SavedView => ({ name, filter: NO_FILTER, layout: 'groups', steps: 0, ...more });

describe('saved graph views', () => {
  test('come back as they were stored', () => {
    const views = [
      view('Garden', { filter: { ...NO_FILTER, types: ['notes'], links: ['', 'supports'], from: '2026-01-02', linkedOnly: true }, layout: 'time', chosen: 'a', steps: 2 }),
      view('Đường nối', { ends: { from: 'a', to: 'b' } }),
    ];
    expect(readViews(JSON.stringify(views))).toEqual(views);
  });

  test('one bad entry costs nothing else, and unknown values fall back', () => {
    for (const text of [null, '', '{', '7', '{"name":"x"}', 'null']) expect(readViews(text)).toEqual([]);
    const text = JSON.stringify([null, 'x', { name: '  ' }, { name: 'ok', filter: { types: [1, 'notes'], from: 'soon', tags: 'x' }, layout: 'spiral', steps: 9, chosen: 5, ends: { from: 'a' } }, { name: 'OK' }]);
    expect(readViews(text)).toEqual([view('ok', { filter: { ...NO_FILTER, types: ['notes'] } })]);
  });

  test('the same name replaces a view in its place, and there is a limit', () => {
    const views = [view('One'), view('Two')];
    expect(addView(views, view('one', { layout: 'time' }))!.map(({ name, layout }) => [name, layout])).toEqual([['one', 'time'], ['Two', 'groups']]);
    expect(views[0]!.layout).toBe('groups');
    const full = Array.from({ length: 30 }, (_, index) => view(`View ${index}`));
    expect(addView(full, view('More'))).toBeUndefined();
    expect(addView(full, view('View 3', { steps: 1 }))).toHaveLength(30);
    expect(addView([], view('Huge', { filter: { ...NO_FILTER, tags: Array.from({ length: 3000 }, (_, i) => `a long tag number ${i}`) } }))).toBeUndefined();
    expect(isPreference('lumen.graph.views', JSON.stringify(full))).toBe(true);
  });

  test('the view on the screen is known whatever the order of its filters', () => {
    const now = view('x', { filter: { ...NO_FILTER, types: ['b', 'a'] }, chosen: 'r' });
    expect(isShown(view('y', { filter: { ...NO_FILTER, types: ['a', 'b'] }, chosen: 'r' }), now)).toBe(true);
    expect(isShown(view('y', { filter: { ...NO_FILTER, types: ['a', 'b'] } }), now)).toBe(false);
  });
});

test('an image is named after its day', () => {
  expect(imageName(new Date(2026, 11, 3))).toBe('lumen-graph-2026-12-03.png');
});
