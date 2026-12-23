import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskProjectsClient } from './task-projects-client';
import type { TaskProject } from './types';

const api = vi.hoisted(() => ({
  createWorkspaceTaskProject: vi.fn(),
  deleteWorkspaceTaskProject: vi.fn(),
  linkWorkspaceTaskProjectTask: vi.fn(),
  listWorkspaceTaskProjectDetails: vi.fn(),
  listWorkspaceTasks: vi.fn(),
  unlinkWorkspaceTaskProjectTask: vi.fn(),
  updateWorkspaceTaskProject: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock('@tuturuuu/internal-api/tasks', () => api);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../tasks-route-context', () => ({
  useTasksHref: () => (path: string) => path,
}));
vi.mock('./projectId/task-project-detail-page-client', () => ({
  default: () => null,
}));
vi.mock('./dialogs/manage-tasks-dialog', () => ({
  ManageTasksDialog: () => null,
}));
vi.mock('./hooks/use-project-filters', () => ({
  useProjectFilters: (projects: TaskProject[]) => ({
    filteredProjects: projects,
    viewMode: 'list',
  }),
}));
vi.mock('./components', () => ({
  ProjectGridCard: () => null,
  ProjectListItem: ({
    onEdit,
    project,
  }: {
    onEdit: (project: TaskProject) => void;
    project: TaskProject;
  }) => (
    <button onClick={() => onEdit(project)} type="button">
      open edit
    </button>
  ),
  ProjectsEmptyState: () => null,
  ProjectsLoadingState: () => null,
  ProjectsToolbar: ({ onCreateClick }: { onCreateClick: () => void }) => (
    <button onClick={onCreateClick} type="button">
      open create
    </button>
  ),
}));

const project = {
  completedTasksCount: 0,
  description: 'Old description',
  id: 'project',
  linkedDocuments: [],
  linkedTasks: [],
  name: 'Platform',
  ticket_key: 'PLA',
} as unknown as TaskProject;

function deferred() {
  let resolve: () => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, reject, resolve };
}

function renderClient() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <TaskProjectsClient
        currentUserId="user"
        initialProjects={[project]}
        wsId="ws"
      />
    </QueryClientProvider>
  );
}

// An open dialog hides the page behind it from role queries.
const open = (dialog: 'create' | 'edit') =>
  fireEvent.click(screen.getByText(`open ${dialog}`));
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const nameField = () => screen.getByLabelText('project_name');
const descriptionField = () => screen.getByLabelText('description_label');

function type(name: string, description: string) {
  fireEvent.change(nameField(), { target: { value: name } });
  fireEvent.change(descriptionField(), { target: { value: description } });
}

function expectText(name: string, description: string) {
  expect(nameField()).toHaveValue(name);
  expect(descriptionField()).toHaveValue(description);
}

const expectClosed = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

const cases = [
  {
    dialog: 'create',
    request: api.createWorkspaceTaskProject,
    saving: 'creating',
    submit: 'create_project',
    success: 'success.project_created',
  },
  {
    dialog: 'edit',
    request: api.updateWorkspaceTaskProject,
    saving: 'updating',
    submit: 'update_project',
    success: 'success.project_updated',
  },
] as const;

describe('TaskProjectsClient dialogs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listWorkspaceTaskProjectDetails.mockReturnValue(new Promise(() => {}));
  });

  it.each(cases)(
    'keeps the $dialog dialog and its text while saving, then closes it',
    async ({ dialog, request, saving, submit, success }) => {
      const save = deferred();
      request.mockReturnValueOnce(save.promise);
      renderClient();
      open(dialog);
      type('Launch', 'Spring');

      press(submit);
      await screen.findByRole('button', { name: saving });
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expectText('Launch', 'Spring');

      await act(async () => save.resolve());
      await expectClosed();
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(success);
      expect(toast.error).not.toHaveBeenCalled();
    }
  );

  it.each(cases)(
    'keeps the $dialog dialog and its text after a failure',
    async ({ dialog, request, submit }) => {
      request.mockRejectedValueOnce(new Error('offline'));
      request.mockResolvedValueOnce(undefined);
      renderClient();
      open(dialog);
      type('Launch', 'Spring');

      press(submit);
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledExactlyOnceWith('offline')
      );
      await screen.findByRole('button', { name: submit });
      expectText('Launch', 'Spring');

      press(submit);
      await expectClosed();
      expect(request).toHaveBeenCalledTimes(2);
    }
  );

  it('opens an empty create dialog after a project was created', async () => {
    api.createWorkspaceTaskProject.mockResolvedValueOnce(undefined);
    renderClient();
    open('create');
    type('Launch', 'Spring');
    press('create_project');
    await expectClosed();

    open('create');

    expectText('', '');
  });

  it('creates one project on a double click', async () => {
    const save = deferred();
    api.createWorkspaceTaskProject.mockReturnValue(save.promise);
    renderClient();
    open('create');
    type('Launch', 'Spring');

    const button = screen.getByRole('button', { name: 'create_project' });
    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => save.resolve());
    await expectClosed();

    expect(api.createWorkspaceTaskProject).toHaveBeenCalledExactlyOnceWith(
      'ws',
      { description: 'Spring', name: 'Launch' }
    );
  });

  it('shows the saved text again after an edit is cancelled', async () => {
    renderClient();
    open('edit');
    type('Launch', 'Spring');
    press('cancel');
    await expectClosed();

    open('edit');

    expectText('Platform', 'Old description');
  });
});
