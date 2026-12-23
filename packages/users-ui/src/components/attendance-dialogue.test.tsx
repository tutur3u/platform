import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttendanceDialog } from './attendance-dialogue';

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  fetch: vi.fn(),
  groupsById: vi.fn(),
  lessons: vi.fn(),
  listGroups: vi.fn(),
  messageError: vi.fn(),
  toast: vi.fn(),
  updated: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  listWorkspaceUserGroupSessions: mocks.lessons,
}));
vi.mock('@tuturuuu/internal-api/user-groups', () => ({
  listAllWorkspaceUserGroups: mocks.listGroups,
  listWorkspaceUserGroupsByIds: mocks.groupsById,
}));
vi.mock('@tuturuuu/ui/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}));

type Messages = Record<string, Record<string, string>>;

const readMessages = (locale: string): Messages =>
  JSON.parse(
    readFileSync(
      resolve(__dirname, `../../../../apps/contacts/messages/${locale}.json`),
      'utf8'
    )
  );
const messagesByLocale = { en: readMessages('en'), vi: readMessages('vi') };

/** The text for a key, which must exist in the message file. */
function textOf(namespace: string, key: string, locale: 'en' | 'vi' = 'en') {
  const value = messagesByLocale[locale][namespace]?.[key];
  if (!value) throw new Error(`Missing text ${namespace}.${key} in ${locale}`);
  return value;
}

const attendanceText = (key: string, locale: 'en' | 'vi' = 'en') =>
  textOf('ws-user-group-attendance', key, locale);
const LATE = attendanceText('late');
const NOT_MARKED = attendanceText('summary_not_marked');
const PRESENT = textOf('ws-user-attendance', 'present');
const SAVE = textOf('common', 'save');

const math = { id: 'math', name: 'Math' };
const music = { id: 'music', name: 'Music' };
const lesson = (id: string, groupId: string, hour: number) => ({
  endsAt: `2026-11-10T${hour + 1}:00:00Z`,
  endTimezone: 'UTC',
  groupId,
  id,
  startsAt: `2026-11-10T${hour}:00:00Z`,
  startTimezone: 'UTC',
  status: 'scheduled',
  title: `Lesson ${id}`,
});
const mark = (status: string, session_id: string | null, group = math) => ({
  date: '2026-11-10',
  groups: [group],
  session_id,
  status,
});

function renderDialog({
  groupIds,
  locale = 'en',
  marks = [],
}: {
  groupIds?: string[];
  locale?: 'en' | 'vi';
  marks?: ReturnType<typeof mark>[];
} = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={messagesByLocale[locale]}
      onError={mocks.messageError}
      timeZone="Asia/Ho_Chi_Minh"
    >
      <QueryClientProvider client={client}>
        <AttendanceDialog
          wsId="ws-1"
          isOpen
          onClose={mocks.close}
          date={new Date(2026, 10, 10)}
          user={{ display_name: 'Student', id: 'user-1' }}
          onAttendanceUpdated={mocks.updated}
          marks={marks}
          groupIds={groupIds}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>('button', { name });
const saveButton = () => button(SAVE);
const isSelected = (name: string | RegExp) =>
  button(name).getAttribute('aria-pressed') === 'true';
const lessonRow = (id: string) =>
  screen.findByRole<HTMLButtonElement>('button', {
    name: new RegExp(`Lesson ${id}`),
  });
const choose = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));

const sent = () =>
  mocks.fetch.mock.calls.map(([url, init]) => {
    const [entry] = JSON.parse(init.body);
    return [
      /user-groups\/([^/]+)\//.exec(url)?.[1],
      entry.session_id,
      entry.status,
    ];
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mocks.fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.fetch.mockImplementation(async () => Response.json({}));
  mocks.listGroups.mockResolvedValue([math]);
  mocks.lessons.mockImplementation(async (_, { groupId }) => ({
    data: groupId === 'math' ? [lesson('one', 'math', 10)] : [],
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function haveSeveralLessons() {
  mocks.listGroups.mockResolvedValue([math, music]);
  mocks.lessons.mockImplementation(async (_, { groupId }) => ({
    data:
      groupId === 'math'
        ? [lesson('one', 'math', 10), lesson('two', 'math', 14)]
        : [lesson('song', 'music', 12)],
  }));
}

describe.each(['en', 'vi'] as const)('texts in %s', (locale) => {
  it('shows words for every status', async () => {
    renderDialog({ locale });
    await screen.findByText(attendanceText('select_session', locale));

    for (const [namespace, key] of [
      ['ws-user-attendance', 'present'],
      ['ws-user-attendance', 'absent'],
      ['ws-user-group-attendance', 'late'],
      ['ws-user-group-attendance', 'summary_not_marked'],
    ] as const) {
      expect(button(textOf(namespace, key, locale))).toBeTruthy();
    }
    expect(button(textOf('common', 'save', locale)).disabled).toBe(false);
    expect(mocks.messageError).not.toHaveBeenCalled();
  });

  it('says when the person is in no group', async () => {
    mocks.listGroups.mockResolvedValue([]);
    renderDialog({ locale });

    expect(
      await screen.findByText(textOf('ws-user-groups', 'no_groups', locale))
    ).toBeTruthy();
    expect(button(textOf('common', 'save', locale)).disabled).toBe(true);
    expect(mocks.messageError).not.toHaveBeenCalled();
  });

  it('explains an older mark on a day with several lessons', async () => {
    haveSeveralLessons();
    renderDialog({ locale, marks: [mark('PRESENT', null)] });
    fireEvent.click(
      await screen.findByRole('button', {
        name: new RegExp(attendanceText('mark_without_lesson', locale)),
      })
    );

    expect(
      screen.getByText(attendanceText('mark_without_lesson_help', locale))
    ).toBeTruthy();
    expect(mocks.messageError).not.toHaveBeenCalled();
  });
});

it('saves the only lesson of the day, starting from its own mark', async () => {
  renderDialog({ marks: [mark('LATE', 'one')] });
  await lessonRow('one');
  expect(isSelected(LATE)).toBe(true);

  fireEvent.click(saveButton());

  await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
  expect(sent()).toEqual([['math', 'one', 'LATE']]);
});

it('selects nothing when the day has several lessons', async () => {
  haveSeveralLessons();
  renderDialog({ marks: [mark('LATE', 'two')] });

  for (const id of ['one', 'two', 'song']) {
    expect((await lessonRow(id)).getAttribute('aria-pressed')).toBe('false');
  }
  expect(screen.queryByRole('button', { name: PRESENT })).toBeNull();
  expect(saveButton().disabled).toBe(true);
});

it("shows each lesson's own mark and saves to the chosen one", async () => {
  haveSeveralLessons();
  renderDialog({ marks: [mark('LATE', 'two'), mark('ABSENT', 'song', music)] });

  expect((await lessonRow('one')).textContent).toContain(NOT_MARKED);
  expect((await lessonRow('two')).textContent).toContain(LATE);
  fireEvent.click(await lessonRow('two'));
  expect(isSelected(LATE)).toBe(true);

  // A choice made for one lesson does not follow to the next.
  await choose(PRESENT);
  fireEvent.click(await lessonRow('song'));
  expect(isSelected(PRESENT)).toBe(false);
  await choose(PRESENT);
  fireEvent.click(saveButton());

  await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
  expect(sent()).toEqual([['music', 'song', 'PRESENT']]);
});

it('can only clear an older mark when the day has several lessons', async () => {
  haveSeveralLessons();
  renderDialog({ marks: [mark('PRESENT', null)] });
  fireEvent.click(
    await screen.findByRole('button', {
      name: new RegExp(attendanceText('mark_without_lesson')),
    })
  );

  expect(button(LATE).disabled).toBe(true);
  expect(saveButton().disabled).toBe(true);
  await choose(NOT_MARKED);
  fireEvent.click(saveButton());

  await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
  expect(sent()).toEqual([['math', null, 'NONE']]);
});

it("keeps to the page's own class", async () => {
  mocks.groupsById.mockResolvedValue([math]);
  renderDialog({ groupIds: ['math'] });
  await lessonRow('one');

  expect(mocks.groupsById).toHaveBeenCalledWith('ws-1', ['math']);
  expect(mocks.listGroups).not.toHaveBeenCalled();
});

it('offers another try when the lessons cannot be loaded', async () => {
  mocks.lessons.mockRejectedValueOnce(new Error('offline'));
  renderDialog();
  await screen.findByText(attendanceText('load_error'));
  expect(saveButton().disabled).toBe(true);

  fireEvent.click(button(attendanceText('retry')));

  expect(await lessonRow('one')).toBeTruthy();
});

it('sends one request for a double click, then reports success', async () => {
  let finish = (_: Response) => {};
  mocks.fetch.mockReturnValue(
    new Promise<Response>((resolve) => {
      finish = resolve;
    })
  );
  renderDialog();
  await choose(PRESENT);

  fireEvent.click(saveButton());
  fireEvent.click(saveButton());

  expect(saveButton().disabled).toBe(true);
  expect(mocks.close).not.toHaveBeenCalled();
  finish(Response.json({}));

  await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
  expect(sent()).toEqual([['math', 'one', 'PRESENT']]);
  expect(mocks.updated).toHaveBeenCalledTimes(1);
  expect(mocks.toast.mock.calls).toEqual([
    [{ title: attendanceText('save_success') }],
  ]);
});

it.each([
  {
    fail: async () => new Response('refused', { status: 403 }),
    failure: 'a refused save',
  },
  {
    fail: async () => {
      throw new TypeError('Failed to fetch');
    },
    failure: 'a lost connection',
  },
])('stays open with the same choice after $failure', async ({ fail }) => {
  mocks.fetch.mockImplementationOnce(fail);
  renderDialog({ marks: [mark('PRESENT', 'one')] });
  await choose(LATE);
  fireEvent.click(saveButton());

  await waitFor(() =>
    expect(mocks.toast.mock.calls).toEqual([
      [{ title: attendanceText('save_error'), variant: 'destructive' }],
    ])
  );
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  expect(isSelected(LATE)).toBe(true);
  expect(mocks.close).not.toHaveBeenCalled();
  expect(mocks.updated).not.toHaveBeenCalled();

  fireEvent.click(saveButton());

  await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
  expect(sent()).toEqual([
    ['math', 'one', 'LATE'],
    ['math', 'one', 'LATE'],
  ]);
});
