import { expect, test } from 'bun:test';
import { SIDE_LIMITS } from '../../src/shared/side/list';
import { isInSide, plainList } from '../src/ui/app/side';
import { en, vi } from '../src/ui/app/texts/chat';
import { groupsOf } from '../src/ui/routes/chat/groups';
import { moduleList, sideOf } from '../src/ui/routes/chat/side-list';
import type { Chat, RunState } from '../src/ui/routes/chat/types';

const NOW = new Date(2026, 11, 26, 14).getTime();
const HOUR = 3_600_000;
const t = ((key: keyof typeof en, values: Record<string, unknown> = {}) =>
  en[key].replace(/\{(\w+)\}/g, (_, name) => String(values[name]))) as never;
const chat = (id: string, more: Partial<Chat> = {}): Chat => ({
  ...{ id, title: `About ${id}`, pinned: false, provider: null, model: null },
  ...{ createdAt: 1, updatedAt: NOW - HOUR },
  ...more,
});
const side = (
  chats: Chat[],
  more: Partial<Parameters<typeof sideOf>[1]> & {
    states?: [string, RunState][];
  } = {}
) =>
  sideOf(
    groupsOf(chats, {
      states: new Map(more.states),
      open: more.open,
      now: NOW,
      isSearch: Boolean(more.answers),
      t,
      language: 'en',
    }),
    {
      ...{ answers: '', isFolded: true, isLoading: false, t },
      chats: new Map(chats.map((one) => [one.id, one])),
      ...more,
    }
  );
const MIXED = [
  chat('a'),
  chat('b', { pinned: true }),
  chat('c', { archived: true }),
  chat('d', { archived: true, pinned: true }),
];

test('the shared search field is cleared on the next account', () => {
  const before = side(MIXED, { answers: 'bread', clears: 1 });
  const after = side(MIXED, { clears: 2 });
  expect(before.search?.clears).toBe(1);
  expect(after.search?.clears).toBe(2);
  expect(after.search?.answers).toBe('');
});

test('the archive is folded: it says how many are in it and sends none of them', () => {
  const { groups } = side(MIXED);
  expect(groups.map(({ id, rows }) => [id, rows.map((row) => row.id)])).toEqual(
    [
      ['pinned', ['b']],
      ['today', ['a']],
      ['archived', []],
    ]
  );
  expect(groups[2]).toMatchObject({
    isFolded: true,
    end: { shown: '2', said: '2 chats' },
  });
  const unfolded = side(MIXED, { isFolded: false }).groups[2];
  expect(unfolded?.isFolded).toBe(false);
  expect(unfolded?.rows.map(({ id }) => id)).toEqual(['c', 'd']);
});

test('a menu action always means the same, and the menu fits the chat', () => {
  const { groups, menus, create } = side(MIXED, { isFolded: false });
  const actions = new Map(
    groups
      .flatMap(({ rows }) => rows)
      .map(({ id, menu }) => [id, menus?.[menu ?? '']?.map((one) => one.id)])
  );
  expect(actions.get('a')).toEqual(['rename', 'pin', 'archive']);
  expect(actions.get('b')).toEqual(['rename', 'unpin', 'archive']);
  expect(actions.get('c')).toEqual(['rename', 'pin', 'restore']);
  expect(actions.get('d')).toEqual(['rename', 'unpin', 'restore']);
  const words = new Map<string, Set<string>>();
  for (const { id, text } of Object.values(menus ?? {}).flat())
    words.set(id, (words.get(id) ?? new Set()).add(text));
  for (const texts of words.values()) expect(texts.size).toBe(1);
  expect(words.has(create?.id ?? '')).toBe(false);
});

test('the sidebar offers no way to delete a chat: that needs a click in the chat itself', () => {
  const { menus } = side(MIXED, { isFolded: false });
  const actions = Object.values(menus ?? {}).flat();
  expect(actions.length).toBeGreaterThan(0);
  expect(actions.filter((one) => one.isDelete || one.isDanger)).toEqual([]);
  expect(actions.map(({ id }) => id)).not.toContain('delete');
});

test('one list, not two: with the sidebar of the window Chat has no column, and other apps keep theirs', () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const withWindow = (tuturuuu: object) =>
    Object.defineProperty(globalThis, 'window', {
      ...{ configurable: true, value: { tuturuuu } },
    });
  try {
    withWindow({ side: {} });
    expect([isInSide('chat'), isInSide('lms')]).toEqual([true, false]);
    withWindow({});
    expect(isInSide('chat')).toBe(false);
  } finally {
    if (before) Object.defineProperty(globalThis, 'window', before);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('the page keeps its fault and its search apart from an empty list', () => {
  expect(side([]).message).toEqual({ text: 'No chats yet' });
  expect(side([], { answers: 'x' }).message).toEqual({
    text: 'No chats found',
  });
  expect(side([], { isLoading: true }).message).toBeUndefined();
  const failed = side([], { fault: 'Not read' });
  expect(failed.message).toMatchObject({ text: 'Not read', isFault: true });
  expect(failed.message?.action?.id).not.toBe(failed.create?.id);
  // Chats that are there stay there, and the fault stands below them.
  const stale = side(MIXED, { fault: 'Not read' });
  expect([stale.message, stale.hint, stale.heard]).toEqual([
    undefined,
    `${en['chat.app.shared']} Not read`,
    'Not read',
  ]);
  // Without a chat the message is read out, and once is enough.
  expect(failed.heard).toBeUndefined();
});

test('what was found says how many, and which words it answers', () => {
  const found = side(MIXED, { answers: ' About ' });
  expect(found.groups.map(({ rows }) => rows.length)).toEqual([4]);
  expect(found.search?.answers).toBe(' About ');
  expect(found.heard).toBe('4 chats');
  expect(side([chat('a')], { answers: 'a' }).heard).toBe('1 chat');
  expect(side([], { answers: 'x' }).heard).toBe('No chats found');
  expect(side(MIXED).heard).toBeUndefined();
});

test('a row holds the title and its end, and nothing else of the chat', () => {
  const secret = chat('a', { provider: 'cloud', model: 'big-model' });
  const list = side([secret], { states: [['a', 'done']], open: 'z' });
  expect(list.groups[0]?.rows).toEqual([
    {
      id: 'a',
      text: 'About a',
      icon: 'conversation',
      end: { mark: 'new', said: 'New answer' },
      menu: 'listed',
    },
  ]);
  expect(JSON.stringify(list)).not.toContain('big-model');
});

test('a title of which nothing may be shown is called a new chat', () => {
  const row = side([chat('a', { title: '\u202e\u200e' })]).groups[0]?.rows[0];
  expect(row?.text).toBe('New chat');
  expect(row?.icon).toBe('conversation');
});

test('a very long list is cut at its end, says so, and keeps to the limit', () => {
  const many = Array.from({ length: SIDE_LIMITS.rows + 5 }, (_, at) =>
    chat(`n${at}`, { updatedAt: NOW - at })
  );
  const list = plainList(side([...many, chat('p', { pinned: true })]));
  const rows = list.groups.flatMap((group) => group.rows);
  expect(rows.length).toBe(SIDE_LIMITS.rows);
  expect(rows[0]?.id).toBe('p');
  expect(rows.at(-1)?.id).toBe(`n${SIDE_LIMITS.rows - 2}`);
  expect(list.hint).toBe(`${en['chat.app.shared']} ${en['chat.app.cut']}`);
  expect(side(MIXED).hint).toBe(en['chat.app.shared']);
});

test('both languages explain who can see saved Mac chats', () => {
  for (const chats of [[], MIXED]) {
    expect(side(chats).hint).toContain('Anyone who uses this Mac account');
    const translate = ((key: keyof typeof en) => vi[key]) as never;
    expect(side(chats, { t: translate }).hint).toContain(
      'Ai dùng tài khoản macOS này'
    );
  }
});

test('the open chat is marked only while its row is there', () => {
  expect(side(MIXED, { open: 'a' }).selected).toBe('a');
  expect(side(MIXED, { open: 'c' }).selected).toBeUndefined();
  expect(side(MIXED, { open: 'c', isFolded: false }).selected).toBe('c');
});

test('Mira’s pages come before conversations, even if the engine is unavailable', () => {
  for (const words of [en, vi]) {
    const translate = ((key: keyof typeof en) => words[key]) as never;
    const list = side([], {
      library: { part: 'graph' },
      t: translate,
      fault: 'Offline',
    });
    expect(list.name).toBe('Mira');
    expect(list.groups[0]?.rows.map(({ text }) => text)).toEqual([
      words['chat.app.part.chat'],
      words['chat.app.part.records'],
      words['chat.app.part.graph'],
      words['chat.app.part.memory'],
    ]);
    expect(list.groups[0]?.rows.map(({ icon }) => icon)).toEqual([
      'conversation', 'records', 'graph', 'memory',
    ]);
    expect(list.search?.label).toBe(words['chat.app.find']);
    expect(list.selected).toBe('library-graph');
    expect(list.message?.action?.id).toBe('read-again');
  }
  const many = Array.from({ length: SIDE_LIMITS.rows }, (_, i) =>
    chat(String(i))
  );
  const list = side(many, { library: {} });
  expect(list.groups.flatMap((group) => group.rows)).toHaveLength(
    SIDE_LIMITS.rows
  );
  expect(list.hint).toContain(en['chat.app.cut']);
});

test('each Lumen module replaces chat actions and rejects a late panel', () => {
  const chatList = side(MIXED, { library: {}, answers: 'private question' });
  const records = {
    part: 'records' as const,
    groups: [
      {
        id: 'kinds',
        rows: [{ id: 'kind-z', text: 'Notes', icon: 'folder' as const }],
      },
    ],
    selected: 'kind-z',
    open() {},
  };
  const list = moduleList(chatList, 'records', records);
  expect(list.selected).toBe('kind-z');
  expect(list.groups[1]?.rows[0]?.text).toBe('Notes');
  for (const part of ['memory', 'graph'] as const) {
    const other = moduleList(chatList, part, records);
    expect(other.groups).toHaveLength(1);
    expect(other.groups[0]?.rows).toEqual(chatList.groups[0]?.rows);
    expect(other.selected).toBe('library-' + part);
    expect(other.create).toBeUndefined();
    expect(other.search).toBeUndefined();
    expect(JSON.stringify(other)).not.toContain('private question');
    expect(JSON.stringify(other)).not.toContain('kind-z');
  }
  expect(chatList.search?.answers).toBe('private question');
});
