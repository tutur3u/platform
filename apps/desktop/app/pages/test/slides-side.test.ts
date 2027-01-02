import { expect, test } from 'bun:test';
import { sideListOf } from '../../src/main/side/check';
import { plainList } from '../src/ui/app/side';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { type InSide, itemsInSide } from '../src/ui/routes/sheets/side-list';

const ENGLISH: Record<string, string> = en;
const VIETNAMESE: Record<string, string> = vi;
const list = (more: Partial<InSide> = {}, words = ENGLISH) =>
  itemsInSide(
    { app: 'slides', isFault: false, answers: '', clears: 0, ...more },
    (key) => words[key] ?? `no words: ${key}`
  );
const rows = [
  { id: 'b', title: 'Kế hoạch tuần', line: 'Mua sữa', icon: 'Presentation' },
  { id: 'a', title: ' \n ', line: ' ', icon: 'Presentation' },
];
/** What the main process keeps of it. Null: it refuses the list. */
const kept = (more?: Partial<InSide>, words?: Record<string, string>) =>
  sideListOf(plainList(list(more, words)), 'slides');

test('the items keep their order, and one without a title has a name', () => {
  const sent = list({ rows, selected: 'a' });
  expect(sent.groups.flatMap((group) => group.rows)).toEqual([
    { id: 'b', text: 'Kế hoạch tuần', line: 'Mua sữa', icon: 'Presentation' },
    { id: 'a', text: 'Untitled', line: undefined, icon: 'Presentation' },
  ]);
  expect(sent.selected).toBe('a');
  expect(sent.message).toBeUndefined();
});
test('reading, nothing yet, nothing found and a fault each say so', () => {
  expect(list().isLoading).toBe(true);
  expect(list({ rows: [] }).message).toEqual({ text: 'No slides yet' });
  const found = list({ rows: [], answers: 'abc' });
  expect(found.message).toEqual({ text: 'Nothing found' });
  expect(found.heard).toBe('Nothing found');
  const fault = list({ isFault: true });
  expect(fault.isLoading).toBe(false);
  expect(fault.message?.isFault).toBe(true);
  expect(fault.message?.action?.id).toBe('again');
  // The ones that were read before stay.
  expect(list({ rows, isFault: true }).message).toBeUndefined();
});
test('a search is answered with the words as they were typed', () => {
  expect(list({ rows, answers: ' ke ', clears: 2 }).search).toEqual({
    label: 'Search slides',
    answers: ' ke ',
    clears: 2,
  });
});
test('the sidebar takes every state in both languages', () => {
  const states = [{}, { rows: [] }, { rows }, { isFault: true }];
  for (const words of [ENGLISH, VIETNAMESE])
    for (const state of states) {
      expect(kept(state, words)).not.toBeNull();
      expect(JSON.stringify(kept(state, words))).not.toContain('no words');
    }
  expect(kept({}, VIETNAMESE)?.search?.label).toBe('Tìm bài trình chiếu');
});
test('the longest list with the longest titles is taken', () => {
  const long = 'ế'.repeat(500);
  const all = Array.from({ length: 2_000 }, (_, n) => ({
    id: `item-${n}`,
    title: long,
    line: long,
  }));
  expect(kept({ rows: all })?.groups[0]?.rows).toHaveLength(2_000);
});
