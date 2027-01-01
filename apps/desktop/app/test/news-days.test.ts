import assert from 'node:assert/strict';
import test from 'node:test';
import {
  byApp,
  dayTitle,
  localDay,
  onlyAbout,
  timeOf,
} from '../pages/src/ui/app/settings/whats-new-days.ts';
import type { About, Build } from '../src/shared/news/entries.ts';

process.env.TZ = 'Asia/Ho_Chi_Minh';
const build = (at: string, ...abouts: About[]): Build => ({
  version: '1.0.0',
  number: null,
  at,
  changes: abouts.map((about) => ({
    id: `${at}-${about}`,
    about,
    kind: 'new',
    text: { en: 'One', vi: 'Một' },
  })),
});

test('builds stand under their day here, not the one in the time itself', () => {
  const late = build('2026-12-24T17:30:00Z', 'notes');
  const early = build('2026-12-24T16:30:00Z', 'notes');
  assert.equal(localDay(new Date(late.at)), '2026-12-25');
  assert.equal(localDay(new Date(early.at)), '2026-12-24');
  assert.equal(timeOf(late.at, 'en'), '00:30');
  assert.equal(timeOf(late.at, 'vi'), '00:30');
});

test('a day is named the way people say it', () => {
  const now = new Date(2027, 0, 1, 0, 5);
  const words = { today: 'Today', yesterday: 'Yesterday' };
  const title = (day: string, language: 'en' | 'vi' = 'en') =>
    dayTitle(day, now, language, words);
  assert.equal(title('2027-01-01'), 'Today');
  assert.equal(title('2026-12-31'), 'Yesterday');
  assert.equal(title('2026-12-30'), '30 December 2026');
  assert.match(title('2026-12-30', 'vi'), /30 tháng 12.*2026/);
  const summer = new Date(2026, 11, 25);
  assert.equal(dayTitle('2026-12-20', summer, 'en', words), '20 December');
});

test('one app leaves out what is not about it, and builds without it', () => {
  const both = build('2026-12-25T02:00:00Z', 'notes', 'tuturuuu');
  const other = build('2026-12-24T02:00:00Z', 'tuturuuu');
  assert.deepEqual(onlyAbout([both, other], null), [both, other]);
  const [only, ...rest] = onlyAbout([both, other], 'notes');
  assert.deepEqual(rest, []);
  assert.deepEqual(
    only?.changes.map(({ about }) => about),
    ['notes']
  );
});

test('the changes of an app stand together, what is new first', () => {
  const { changes } = build('2026-12-25T02:00:00Z', 'notes', 'chat', 'notes');
  const [first, chat, last] = changes;
  assert.ok(first && chat && last);
  const fixed = { ...first, id: 'fixed', kind: 'fixed' } as const;
  assert.deepEqual(byApp([fixed, chat, last]), [
    ['notes', [last, fixed]],
    ['chat', [chat]],
  ]);
  assert.deepEqual(byApp([]), []);
});
