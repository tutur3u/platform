import { expect, test } from 'bun:test';
import { en } from '../src/ui/app/texts/chat';
import { groupsOf, shortTime } from '../src/ui/routes/chat/groups';
import type { Chat, RunState } from '../src/ui/routes/chat/types';

const at = (month: number, day: number, hour = 9, minute = 5, year = 2026) =>
  new Date(year, month - 1, day, hour, minute).getTime();
const NOW = at(12, 26, 14);
const chat = (
  id: string,
  updatedAt: number,
  more: Partial<Chat> = {}
): Chat => ({
  ...{ id, title: id, pinned: false, provider: null, model: null },
  ...{ createdAt: 1, updatedAt },
  ...more,
});
const shown = (
  chats: Chat[],
  more: {
    open?: string;
    isSearch?: boolean;
    states?: [string, RunState][];
  } = {}
) =>
  groupsOf(chats, {
    states: new Map(more.states),
    open: more.open,
    now: NOW,
    isSearch: more.isSearch ?? false,
    t: ((key: keyof typeof en) => en[key]) as never,
    language: 'en',
  });

const CHATS = [
  chat('old', at(12, 2)),
  chat('late yesterday', at(12, 25, 23, 59)),
  chat('early today', at(12, 26, 0, 0)),
  chat('today', at(12, 26, 9, 30)),
  chat('kept', at(3, 1), { pinned: true }),
  chat('away', at(12, 26), { archived: true }),
  chat('away and pinned', at(12, 25), { archived: true, pinned: true }),
];

test('chats stand by day, the newest first, and an empty group is left out', () => {
  expect(
    shown(CHATS).map(({ text, rows }) => [text, rows.map(({ id }) => id)])
  ).toEqual([
    ['Pinned', ['kept']],
    ['Today', ['today', 'early today']],
    ['Yesterday', ['late yesterday']],
    ['Earlier', ['old']],
    ['Archived', ['away', 'away and pinned']],
  ]);
  expect(shown([chat('one', at(12, 26))]).map(({ id }) => id)).toEqual([
    'today',
  ]);
  expect(shown([])).toEqual([]);
});

test('what was found is one list without headings, also with archived chats', () => {
  const [found, ...others] = shown(CHATS, { isSearch: true });
  expect(others).toEqual([]);
  expect(found?.text).toBeUndefined();
  expect(found?.rows.length).toBe(CHATS.length);
});

test('a row ends in one thing: being written, new, or the time', () => {
  const ends = (states: [string, RunState][], open?: string) =>
    shown([chat('one', at(12, 26, 9, 30))], { states, open })[0]?.rows[0]?.end;
  expect(ends([['one', 'writing']])?.mark).toBe('busy');
  expect(ends([['one', 'waiting']], 'one')?.mark).toBe('busy');
  expect(ends([['one', 'done']])?.mark).toBe('new');
  // Whoever has the chat open sees the answer already.
  expect(ends([['one', 'done']], 'one')).toMatchObject({ shown: '09:30' });
  expect(ends([])?.mark).toBeUndefined();
});

test('the time is short, with the year only when it is another one', () => {
  expect(shortTime(at(12, 25, 18, 5), NOW, 'en')).toBe('18:05');
  expect(shortTime(at(12, 22), NOW, 'en')).toBe('22 Dec');
  expect(shortTime(at(12, 22), NOW, 'vi')).toBe('22/12');
  expect(shortTime(at(12, 22, 9, 5, 2025), NOW, 'en')).toBe('22 Dec 2025');
});
