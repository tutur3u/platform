import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { calendarSide } from '../../src/page/nextdays';
import { tasksSide } from '../../src/page/tasklists';
import { textFor } from '../../src/page/text';
import { SIDE_STYLE } from '../../src/main/side/style';
import type { SideList } from '../../src/shared/side/list';
import { moduleList, sideOf as chatSide } from '../src/ui/routes/chat/side-list';
import { cmsList } from '../src/ui/routes/cms/side-list';
import { contactsInSide } from '../src/ui/routes/contacts/side-list';
import { docsInSide } from '../src/ui/routes/docs/side-list';
import { formsSideOf } from '../src/ui/routes/forms/side-list';
import { sideOf as notesSide } from '../src/ui/routes/own-notes/side-list';
import { sideOf as tasksPageSide } from '../src/ui/routes/own-tasks/side-list';
import { itemsInSide } from '../src/ui/routes/sheets/side-list';
import { toolsList } from '../src/ui/routes/tools/side-list';

const t = ((key: string) => key) as never;
const NOW = new Date(2026, 11, 26, 14);
const AT = NOW.getTime();
const typed = { answers: '', clears: 0 };
const item = [{ id: 'a', title: 'A page', line: '' }];

const chats = chatSide(
  [{ id: 'today', text: 'Today', rows: [{ id: 'c', text: 'A chat' }] }] as never,
  {
    chats: new Map(),
    library: {},
    ...typed,
    isFolded: false,
    isLoading: false,
    t,
  }
);

/** What each builder of rows sends, by the file that it is in. */
const lists: Record<string, SideList[]> = {
  chat: [chats, moduleList(chats, 'graph')],
  cms: [
    cmsList(
      [{ id: 's', title: 'News', parent: null, line: '', changed_at: 1 }],
      [],
      undefined,
      undefined,
      '',
      0,
      t
    ),
    cmsList(
      [{ id: 's', title: 'News', parent: null, line: '', changed_at: 1 }],
      [{ id: 'e', title: 'Morning', parent: 's', line: '', changed_at: 1 }],
      's',
      undefined,
      '',
      0,
      t
    ),
  ],
  contacts: [
    contactsInSide(
      {
        ...typed,
        rows: [
          { id: 'n', name: 'An Nguyen', line: '' },
          { id: 'd', name: '0901 234 567', line: '' },
        ],
      },
      t
    ),
  ],
  docs: [
    docsInSide(
      {
        ...typed,
        isFault: false,
        rows: [
          {
            ...{ id: 'p', title: 'A page', line: '', parent: null },
            ...{ position: 0, changed_at: 0, level: 0 },
            ...{ hasInside: false, isUnfolded: false },
          },
        ],
      },
      t
    ),
  ],
  forms: [
    formsSideOf(
      { ...typed, all: [{ id: 'f', title: 'Survey', changed_at: AT }] },
      { t, language: 'en' },
      AT
    ),
  ],
  'own-notes': [
    notesSide(
      {
        ...typed,
        isArchiveOpen: true,
        all: [
          { id: 'n', name: 'A note', line: '', archived: 0, changed_at: AT },
          { id: 'o', name: 'Put away', line: '', archived: 1, changed_at: AT },
        ],
      },
      { t, language: 'en' },
      AT
    ),
  ],
  'own-tasks': [
    tasksPageSide(
      {
        at: 'open',
        hasFleet: true,
        lists: [
          { id: 'l', name: 'A', status: 'active', colour: 'blue', open: 1 },
        ],
      },
      { t }
    ),
  ],
  sheets: (['sheets', 'slides', 'whiteboards', 'vision'] as const).map((app) =>
    itemsInSide({ ...typed, app, isFault: false, rows: item }, t)
  ),
  tools: [toolsList('qr', t)],
};

const words = textFor('en');
const ofThisMac = [
  tasksSide(
    {
      at: 'open',
      counts: { open: 1, done: 1 },
      lists: [
        { id: 'l', name: 'A', status: 'active', colour: 'blue', open: 1 },
      ] as never,
    },
    words
  ),
  calendarSide(
    {
      events: [
        {
          ...{ id: 'e', title: 'Lunch', colour: 'blue', first: null },
          ...{ last: null, start: AT, end: AT + 3_600_000 },
        },
      ] as never,
      open: null,
    },
    { t: words, language: 'en', now: NOW }
  ),
];

test('no row of the sidebar is left without an icon or a colour', () => {
  for (const list of [...Object.values(lists).flat(), ...ofThisMac]) {
    const rows = list.groups.flatMap((group) => group.rows);
    expect(rows.length).toBeGreaterThan(0);
    // The initials of a person stand in the place of their picture.
    const bare = rows.filter((r) => !r.icon && !r.colour && !r.initials);
    expect([list.app, bare.map(({ id }) => id)]).toEqual([list.app, []]);
  }
});

test('every builder of rows is looked at', () => {
  const routes = new URL('../src/ui/routes/', import.meta.url);
  const built = readdirSync(routes).filter((name) => {
    try {
      readFileSync(new URL(`${name}/side-list.ts`, routes));
      return true;
    } catch {
      return false;
    }
  });
  expect(Object.keys(lists).sort()).toEqual(built.sort());
});

test('a page below a page keeps its icon inside the folded sidebar', () => {
  // Its indent is written on the row itself, so the rule has to win over that.
  expect(SIDE_STYLE).toContain('width: 2rem; padding: 0 !important;');
});
