import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModuleDetailClient } from './client';
import { useModuleDetail } from './use-module-detail';

const api = vi.hoisted(() => ({
  createWorkspaceCourseModule: vi.fn(),
  createWorkspaceCourseModuleGroup: vi.fn(),
  deleteWorkspaceCourseModule: vi.fn(),
  deleteWorkspaceCourseModuleGroup: vi.fn(),
  listWorkspaceCourseModuleGroups: vi.fn(),
  listWorkspaceCourseModules: vi.fn(),
  listWorkspaceCourseTests: vi.fn(),
  reorderWorkspaceCourseModuleGroups: vi.fn(),
  reorderWorkspaceCourseModulesInModuleGroup: vi.fn(),
  updateWorkspaceCourseModule: vi.fn(),
  updateWorkspaceCourseModuleGroup: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock('@tuturuuu/internal-api', () => api);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('next/link', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/components/teach-operations/course-members-panel', () => ({
  CourseMembersPanel: () => null,
}));
vi.mock(
  '@/components/teach-operations/course-student-performance-panel',
  () => ({ CourseStudentPerformancePanel: () => null })
);
vi.mock('./ai-generate-dialog', () => ({ AiGenerateDialog: () => null }));
vi.mock('./course-test-dialog', () => ({ CourseTestDialog: () => null }));
vi.mock('./module-storage-dialog', () => ({ ModuleStorageDialog: () => null }));
vi.mock('./module-item-row', () => ({
  ModuleItemRow: ({ module }: { module: { name: string } }) => module.name,
}));

const SECTION_ERROR = 'ws-course-modules.group_save_error';
const REORDER_ERROR = 'ws-course-modules.reorder_failed';
const MODULE_ERROR = 'common.error_saving_content';

type Detail = ReturnType<typeof useModuleDetail>;

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  // Only the first load answers, so a later refetch can't hide a missing undo.
  const pending = new Promise(() => {});
  api.listWorkspaceCourseModuleGroups
    .mockResolvedValueOnce([
      { id: 'one', title: 'One' },
      { id: 'two', title: 'Two' },
    ])
    .mockReturnValue(pending);
  api.listWorkspaceCourseModules
    .mockResolvedValueOnce([
      {
        id: 'a',
        is_published: false,
        module_group_id: 'one',
        name: 'A',
        sort_key: 1,
      },
      {
        id: 'b',
        is_published: false,
        module_group_id: 'one',
        name: 'B',
        sort_key: 2,
      },
    ])
    .mockReturnValue(pending);
  api.listWorkspaceCourseTests.mockResolvedValue({ data: [] });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('useModuleDetail', () => {
  async function renderDetail() {
    const view = renderHook(() => useModuleDetail('ws', 'course'), {
      wrapper: wrapper(),
    });
    await waitFor(() =>
      expect(view.result.current.groups[0]?.modules).toHaveLength(2)
    );
    return view.result;
  }

  it.each([
    {
      name: 'adding a section',
      request: api.createWorkspaceCourseModuleGroup,
      run: (detail: Detail) => detail.createGroup.mutate('New'),
      text: SECTION_ERROR,
    },
    {
      name: 'renaming a section',
      request: api.updateWorkspaceCourseModuleGroup,
      run: (detail: Detail) =>
        detail.renameGroup.mutate({ moduleGroupId: 'one', title: 'New' }),
      text: SECTION_ERROR,
    },
    {
      name: 'deleting a section',
      request: api.deleteWorkspaceCourseModuleGroup,
      run: (detail: Detail) => detail.deleteGroup.mutate('one'),
      text: SECTION_ERROR,
    },
    {
      name: 'reordering sections',
      request: api.reorderWorkspaceCourseModuleGroups,
      run: (detail: Detail) => detail.reorderGroups.mutate(['two', 'one']),
      text: REORDER_ERROR,
    },
    {
      name: 'adding a module',
      request: api.createWorkspaceCourseModule,
      run: (detail: Detail) =>
        detail.createModule.mutate({ moduleGroupId: 'one', name: 'New' }),
      text: MODULE_ERROR,
    },
    {
      name: 'renaming a module',
      request: api.updateWorkspaceCourseModule,
      run: (detail: Detail) =>
        detail.renameModule.mutate({ moduleId: 'a', name: 'New' }),
      text: MODULE_ERROR,
    },
    {
      name: 'publishing a module',
      request: api.updateWorkspaceCourseModule,
      run: (detail: Detail) =>
        detail.togglePublished.mutate({ is_published: true, moduleId: 'a' }),
      text: MODULE_ERROR,
    },
    {
      name: 'deleting a module',
      request: api.deleteWorkspaceCourseModule,
      run: (detail: Detail) => detail.deleteModule.mutate('a'),
      text: MODULE_ERROR,
    },
    {
      name: 'reordering modules',
      request: api.reorderWorkspaceCourseModulesInModuleGroup,
      run: (detail: Detail) =>
        detail.reorderModules.mutate({
          moduleGroupId: 'one',
          moduleIds: ['b', 'a'],
        }),
      text: REORDER_ERROR,
    },
  ])('shows one error when $name fails', async ({ request, run, text }) => {
    request.mockRejectedValue(new Error('offline'));
    const detail = await renderDetail();

    act(() => run(detail.current));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(text)
    );
  });

  const sections = (detail: Detail) => detail.groups.map(({ id }) => id);
  const modules = (detail: Detail) =>
    detail.groups[0]?.modules.map(({ id }) => id);

  it.each([
    {
      after: ['two', 'one'],
      before: ['one', 'two'],
      name: 'section order',
      read: sections,
      request: api.reorderWorkspaceCourseModuleGroups,
      run: (detail: Detail) => detail.reorderGroups.mutate(['two', 'one']),
    },
    {
      after: ['b', 'a'],
      before: ['a', 'b'],
      name: 'module order',
      read: modules,
      request: api.reorderWorkspaceCourseModulesInModuleGroup,
      run: (detail: Detail) =>
        detail.reorderModules.mutate({
          moduleGroupId: 'one',
          moduleIds: ['b', 'a'],
        }),
    },
    {
      after: true,
      before: false,
      name: 'published state',
      read: (detail: Detail) => detail.groups[0]?.modules[0]?.is_published,
      request: api.updateWorkspaceCourseModule,
      run: (detail: Detail) =>
        detail.togglePublished.mutate({ is_published: true, moduleId: 'a' }),
    },
  ])(
    'goes back to the old $name after a failure',
    async ({ after, before, read, request, run }) => {
      let fail: (error: Error) => void = () => {};
      request.mockImplementation(
        () =>
          new Promise((_, reject) => {
            fail = reject;
          })
      );
      const detail = await renderDetail();
      expect(read(detail.current)).toEqual(before);

      act(() => run(detail.current));
      await waitFor(() => expect(read(detail.current)).toEqual(after));
      await waitFor(() => expect(request).toHaveBeenCalled());
      await act(async () => fail(new Error('offline')));

      await waitFor(() => expect(read(detail.current)).toEqual(before));
    }
  );
});

describe('ModuleDetailClient', () => {
  async function renderPage() {
    render(
      <ModuleDetailClient courseId="course" workspaceName="W" wsId="ws" />,
      { wrapper: wrapper() }
    );
    await screen.findByText('One');
  }

  const cases = [
    {
      name: 'section',
      open: () =>
        fireEvent.click(
          screen.getByRole('button', { name: 'teachModules.addSection' })
        ),
      placeholder: 'Section name…',
      request: api.createWorkspaceCourseModuleGroup,
      text: SECTION_ERROR,
    },
    {
      name: 'module',
      open: () =>
        fireEvent.click(
          screen.getAllByRole('button', { name: 'Add module' })[0]!
        ),
      placeholder: 'Module name…',
      request: api.createWorkspaceCourseModule,
      text: MODULE_ERROR,
    },
  ];

  it.each(cases)(
    'keeps the $name field and its name until it is saved',
    async ({ open, placeholder, request, text }) => {
      request.mockRejectedValueOnce(new Error('offline'));
      request.mockResolvedValueOnce({});
      await renderPage();
      open();
      const field = screen.getByPlaceholderText<HTMLInputElement>(placeholder);
      fireEvent.change(field, { target: { value: 'Cells' } });

      fireEvent.keyDown(field, { key: 'Enter' });
      fireEvent.keyDown(field, { key: 'Enter' });
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledExactlyOnceWith(text)
      );
      await waitFor(() => expect(field.readOnly).toBe(false));
      expect(request).toHaveBeenCalledOnce();
      expect(screen.getByPlaceholderText(placeholder)).toBe(field);
      expect(field.value).toBe('Cells');

      fireEvent.keyDown(field, { key: 'Enter' });
      await waitFor(() =>
        expect(screen.queryByPlaceholderText(placeholder)).toBeNull()
      );
      expect(request).toHaveBeenCalledTimes(2);

      open();
      expect(
        screen.getByPlaceholderText<HTMLInputElement>(placeholder).value
      ).toBe('');
    }
  );
});
