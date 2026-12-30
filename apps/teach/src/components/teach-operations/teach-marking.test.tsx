import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { GradebookPanel } from './gradebook-panel';
import { PostMarkingPage } from './marking/marking-page';
import { OperationsPageClient } from './operations-page-client';
import { PostDialog } from './marking/post-dialog';
import { PostsPanel } from './posts-panel';

const api = vi.hoisted(() => ({
  createWorkspaceCourseIndicator: vi.fn(),
  createWorkspaceCoursePost: vi.fn(),
  deleteWorkspaceCourseIndicator: vi.fn(),
  deleteWorkspaceCoursePost: vi.fn(),
  getWorkspaceCoursePost: vi.fn(),
  listWorkspaceCourseIndicators: vi.fn(),
  listWorkspaceCourseMembers: vi.fn(),
  listWorkspaceCoursePosts: vi.fn(),
  listWorkspaceCourses: vi.fn(),
  restoreWorkspaceCourseIndicator: vi.fn(),
  saveWorkspaceCoursePostResults: vi.fn(),
  updateWorkspaceCourseIndicator: vi.fn(),
  updateWorkspaceCourseIndicators: vi.fn(),
  updateWorkspaceCoursePost: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
const replace = vi.hoisted(() => vi.fn());

vi.mock('@tuturuuu/internal-api', () => api);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('@/constants/common', () => ({ LEARN_APP_URL: 'https://learn.test' }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  usePathname: () => '/center/metrics',
  useRouter: () => ({ replace }),
}));
vi.mock('./attendance-panel', () => ({ AttendancePanel: () => null }));
vi.mock('./reports-panel', () => ({ ReportsPanel: () => null }));

const ALL = { create: true, delete: true, update: true };
const CLASS = { courseId: 'class-a', wsId: 'center' };
const ITEM = { description: null, id: 'item', max_score: 10, title: 'Essay' };

let marks: object[];
let results: object[];

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  marks = [
    { feedback: 'Well done.', indicator_id: 'unit', user_id: 'an', value: 8.5 },
  ];
  results = [];
  api.listWorkspaceCourses.mockResolvedValue({
    data: [
      { id: 'class-a', name: 'Class A' },
      { id: 'class-b', name: 'Class B' },
    ],
  });
  api.listWorkspaceCourseMembers.mockResolvedValue({
    data: [
      { full_name: 'An', id: 'an', role: 'STUDENT' },
      { full_name: 'Binh', id: 'binh', role: 'STUDENT' },
      { full_name: 'Teacher', id: 'teacher', role: 'TEACHER' },
      { archived: true, full_name: 'Gone', id: 'gone', role: 'STUDENT' },
    ],
  });
  api.listWorkspaceCourseIndicators.mockImplementation(async () => ({
    indicators: [{ id: 'unit', name: 'Unit 6', unit: 'points' }],
    permissions: ALL,
    removed: [],
    values: marks,
  }));
  api.updateWorkspaceCourseIndicators.mockImplementation(
    async (_ws, _course, [change]) => {
      const same = (mark: any) => mark.user_id === change.user_id;
      const before = marks.find(same);
      marks = [
        ...marks.filter((mark) => !same(mark)),
        { feedback: null, value: null, ...before, ...change },
      ];
    }
  );
  api.getWorkspaceCoursePost.mockImplementation(async () => ({
    permissions: { update: true },
    post: {
      content: 'Write',
      homework_content: [ITEM],
      id: 'p',
      title: 'Essay',
    },
    results,
  }));
  api.saveWorkspaceCoursePostResults.mockImplementation(
    async (_ws, _course, _post, [result]) => {
      results = [
        {
          homework_results: {},
          is_completed: false,
          notes: null,
          ...results[0],
          ...result,
          approval_status: 'PENDING',
          mark_version: 'v1',
        },
      ];
      return { versions: { [result.user_id]: 'v1' } };
    }
  );
  api.listWorkspaceCoursePosts.mockResolvedValue({
    markingReady: true,
    data: [
      {
        created_at: '2026-12-20',
        homework_content: [ITEM],
        id: 'p1',
        marked: 2,
        title: 'Ngữ pháp',
      },
      {
        created_at: '2026-12-21',
        homework_content: [ITEM],
        id: 'p2',
        marked: 1,
        title: 'Bài nghe',
      },
    ],
    nextCursor: null,
    permissions: ALL,
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function show(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </NextIntlClientProvider>
  );
  return client;
}
const field = (name: string) =>
  screen.findByRole<HTMLInputElement>('textbox', { name });
const type = (input: HTMLElement, value: string) => {
  input.focus();
  fireEvent.change(input, { target: { value } });
};
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));

it('saves a mark and moves down the class on Enter', async () => {
  show(<GradebookPanel {...CLASS} />);
  const an = await field('Unit 6, An');
  expect(screen.queryByText('Teacher')).toBeNull();
  expect(screen.queryByText('Gone')).toBeNull();
  type(an, '9,5');
  fireEvent.keyDown(an, { key: 'Enter' });

  expect(document.activeElement).toBe(await field('Unit 6, Binh'));
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe('Saved')
  );
  expect(api.updateWorkspaceCourseIndicators).toHaveBeenCalledExactlyOnceWith(
    'center',
    'class-a',
    [{ indicator_id: 'unit', user_id: 'an', value: 9.5 }]
  );
  expect(an.value).toBe('9.5');
});

it('keeps a mark that was not saved, and saves it on retry', async () => {
  api.updateWorkspaceCourseIndicators.mockRejectedValueOnce(
    new Error('offline')
  );
  show(<GradebookPanel {...CLASS} />);
  const binh = await field('Unit 6, Binh');
  type(binh, '7');
  fireEvent.blur(binh);

  await screen.findByRole('alert');
  expect(binh.value).toBe('7');
  press('Retry');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(marks).toContainEqual(
    expect.objectContaining({ user_id: 'binh', value: 7 })
  );
});

it('saves feedback for one student without touching the mark', async () => {
  show(<GradebookPanel {...CLASS} />);
  await field('Unit 6, An');
  press('Write feedback: Unit 6, Binh');
  const panel = within(await screen.findByRole('dialog'));
  type(panel.getByRole('textbox', { name: 'Feedback for Binh' }), 'Read more.');
  // Closing right away still saves what was typed.
  fireEvent.click(panel.getByRole('button', { name: 'Close' }));

  await waitFor(() =>
    expect(api.updateWorkspaceCourseIndicators).toHaveBeenCalledExactlyOnceWith(
      'center',
      'class-a',
      [{ feedback: 'Read more.', indicator_id: 'unit', user_id: 'binh' }]
    )
  );
});

it('says what a deleted column takes with it, and can undo', async () => {
  api.deleteWorkspaceCourseIndicator.mockResolvedValue({});
  api.restoreWorkspaceCourseIndicator.mockResolvedValue({});
  show(<GradebookPanel {...CLASS} />);
  await field('Unit 6, An');
  fireEvent.pointerDown(
    screen.getByRole('button', { name: 'Options for Unit 6' }),
    { button: 0 }
  );
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
  await screen.findByText(/^1 mark and 1 comment will be deleted/);
  press('Delete');

  await waitFor(() => expect(toast.success).toHaveBeenCalled());
  toast.success.mock.calls[0]?.[1].action.onClick();
  await waitFor(() =>
    expect(api.restoreWorkspaceCourseIndicator).toHaveBeenCalledWith(
      'center',
      'class-a',
      'unit'
    )
  );
});

it('keeps the displayed version when another teacher saves during typing', async () => {
  const row = {
    user_id: 'an',
    notes: 'Before',
    is_completed: false,
    homework_results: {},
    approval_status: 'PENDING',
    mark_version: 'before',
  };
  results = [row];
  const client = show(<PostMarkingPage {...CLASS} itemId="p" />);
  const mark = await field('Mark for An');
  type(mark, '8');
  results = [{ ...row, notes: 'Changed elsewhere', mark_version: 'after' }];
  await client.refetchQueries();
  await screen.findByDisplayValue('Changed elsewhere');
  fireEvent.blur(mark);
  await waitFor(() =>
    expect(api.saveWorkspaceCoursePostResults).toHaveBeenCalledWith(
      'center',
      'class-a',
      'p',
      [expect.objectContaining({ version: 'before' })]
    )
  );
});

it('retains an unsaved mark while the database interface refreshes', async () => {
  const pending = Object.assign(new Error('Unavailable'), {
    code: 'marking_pending',
    status: 503,
  });
  api.getWorkspaceCoursePost.mockRejectedValueOnce(pending);
  show(<PostMarkingPage {...CLASS} itemId="p" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
  const mark = await field('Mark for An');
  type(mark, '8');
  api.saveWorkspaceCoursePostResults.mockRejectedValueOnce(pending);
  fireEvent.blur(mark);
  await screen.findByText(/Marking is temporarily unavailable/);
  expect((await field('Mark for An')).value).toBe('8');
  fireEvent.blur(mark);
  await waitFor(() =>
    expect(api.saveWorkspaceCoursePostResults).toHaveBeenCalledTimes(2)
  );
  await waitFor(() =>
    expect(screen.queryByText(/Marking is temporarily unavailable/)).toBeNull()
  );
});

it('shows the concurrent comment and only reapplies after explicit comparison', async () => {
  const row = {
    user_id: 'an',
    notes: 'Before',
    is_completed: false,
    homework_results: {},
    approval_status: 'PENDING',
    mark_version: 'initial',
  };
  results = [row];
  show(<PostMarkingPage {...CLASS} itemId="p" />);
  const feedback = await field('Feedback for An');
  type(feedback, 'My edit');
  results = [{ ...row, notes: 'Their edit', mark_version: 'new' }];
  api.saveWorkspaceCoursePostResults.mockRejectedValueOnce(
    Object.assign(new Error('Conflict'), { status: 409 })
  );
  fireEvent.blur(feedback);
  const apply = await screen.findByRole('button', { name: 'Apply my changes' });
  expect(apply.parentElement?.textContent).toContain('Their edit');
  expect((await field('Feedback for An')).value).toBe('My edit');
  expect(api.saveWorkspaceCoursePostResults).toHaveBeenCalledTimes(1);
  fireEvent.click(apply);
  await waitFor(() =>
    expect(api.saveWorkspaceCoursePostResults).toHaveBeenLastCalledWith(
      'center',
      'class-a',
      'p',
      [{ user_id: 'an', notes: 'My edit', version: 'new' }]
    )
  );
});

it('reviews a newer maximum and reapplies only the changed title', async () => {
  const original = {
    content: 'Write',
    created_at: '2026-12-20',
    homework_content: [ITEM],
    id: 'p',
    marked: 0,
    mark_version: 'original',
    post_approval_status: 'PENDING' as const,
    title: 'Essay',
  };
  api.updateWorkspaceCoursePost
    .mockRejectedValueOnce(
      Object.assign(new Error('Conflict'), { status: 409 })
    )
    .mockResolvedValueOnce({});
  api.getWorkspaceCoursePost.mockResolvedValueOnce({
    post: {
      ...original,
      mark_version: 'updated',
      homework_content: [{ ...ITEM, max_score: 20 }],
    },
  });
  show(<PostDialog {...CLASS} onClose={() => {}} post={original} />);
  type(await screen.findByDisplayValue('Essay'), 'New title');
  press('Save');
  const apply = await screen.findByRole('button', { name: 'Apply my changes' });
  expect(screen.getByRole('alert').textContent).toContain('20');
  expect(screen.getByDisplayValue('New title')).toBeTruthy();
  fireEvent.click(apply);
  await waitFor(() =>
    expect(api.updateWorkspaceCoursePost).toHaveBeenCalledTimes(2)
  );
  expect(
    api.updateWorkspaceCoursePost.mock.calls.map((call) => call[3])
  ).toEqual([
    { title: 'New title', version: 'original' },
    { title: 'New title', version: 'updated' },
  ]);
});

it('marks an assignment out of its maximum', async () => {
  show(<PostMarkingPage {...CLASS} itemId="p" />);
  const mark = await field('Mark for An');
  type(mark, '11');
  fireEvent.blur(mark);
  expect(screen.getByRole('alert').textContent).toBe('At most 10');
  expect(api.saveWorkspaceCoursePostResults).not.toHaveBeenCalled();

  type(mark, '8');
  fireEvent.blur(mark);
  const feedback = await field('Feedback for An');
  type(feedback, 'Good ideas.');
  fireEvent.blur(feedback);

  await waitFor(() =>
    expect(api.saveWorkspaceCoursePostResults).toHaveBeenCalledTimes(2)
  );
  // Each save holds only its change, so it never undoes a colleague's.
  expect(
    api.saveWorkspaceCoursePostResults.mock.calls.map((call) => call[3])
  ).toEqual([
    [
      {
        homework_results: { item: { completed: true, score: 8 } },
        user_id: 'an',
        version: null,
      },
    ],
    [{ notes: 'Good ideas.', user_id: 'an', version: 'v1' }],
  ]);
  await screen.findByText('1/2 marked');
});

it('finds assignments without accents and those left to mark', async () => {
  show(<PostsPanel {...CLASS} />);
  type(await screen.findByRole('searchbox'), 'ngu phap');
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(
    screen.getByRole('link', { name: 'Ngữ pháp' }).getAttribute('href')
  ).toBe('/center/assignments/p1?course=class-a');
  press('Not fully marked');
  screen.getByText('No assignment matches');
});

it('does not carry a mark to another class', async () => {
  show(<OperationsPageClient mode="metrics" wsId="center" />);
  type(await field('Unit 6, Binh'), '6x');
  fireEvent.change(screen.getByRole('combobox'), {
    target: { value: 'class-b' },
  });
  await waitFor(() =>
    expect(api.listWorkspaceCourseIndicators).toHaveBeenCalledWith(
      'center',
      'class-b'
    )
  );
  expect((await field('Unit 6, Binh')).value).toBe('');
  expect(replace).toHaveBeenCalledWith('/center/metrics?course=class-b', {
    scroll: false,
  });
});
