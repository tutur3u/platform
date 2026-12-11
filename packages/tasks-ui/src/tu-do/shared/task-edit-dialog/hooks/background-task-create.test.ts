import { QueryClient } from '@tanstack/react-query';
import type { Task } from '@tuturuuu/types/primitives/Task';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockCreateTask,
  mockCreateWorkspaceTaskRelationship,
  mockDispatchTaskSoundCue,
  mockFetchIdentity,
  mockSaveScheduling,
  mockToastError,
  mockUpdateDescription,
  mockUpdateTask,
} = vi.hoisted(() => ({
  mockCreateTask: vi.fn(),
  mockCreateWorkspaceTaskRelationship: vi.fn(),
  mockDispatchTaskSoundCue: vi.fn(),
  mockFetchIdentity: vi.fn(),
  mockSaveScheduling: vi.fn(),
  mockToastError: vi.fn(),
  mockUpdateDescription: vi.fn(),
  mockUpdateTask: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api')>()),
  updateCurrentUserTaskSchedulingSettings: mockSaveScheduling,
}));

vi.mock('@tuturuuu/internal-api/tasks', async () => ({
  ...(await vi.importActual<typeof import('@tuturuuu/internal-api/tasks')>(
    '@tuturuuu/internal-api/tasks'
  )),
  createWorkspaceTaskRelationship: mockCreateWorkspaceTaskRelationship,
}));

vi.mock('@tuturuuu/ui/hooks/use-current-user-identity', () => ({
  fetchCurrentUserIdentity: mockFetchIdentity,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mockToastError, success: vi.fn() },
}));

vi.mock('@tuturuuu/utils/task-helper', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/utils/task-helper')>()),
  createTask: mockCreateTask,
}));

vi.mock('./task-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./task-api')>()),
  updateWorkspaceTask: mockUpdateTask,
  updateWorkspaceTaskDescription: mockUpdateDescription,
}));

vi.mock('../../task-sound-effects', () => ({
  dispatchTaskSoundCue: mockDispatchTaskSoundCue,
}));

import {
  type BackgroundTaskCreateOptions,
  countInFlightTaskCreates,
  restoreFailedTaskCreateDraft,
  submitTaskCreateInBackground,
} from './background-task-create';

const DRAFT_KEY = 'tu-do:task-draft:board-1';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createOptions(
  overrides: Partial<BackgroundTaskCreateOptions> = {}
): BackgroundTaskCreateOptions {
  return {
    autoSchedule: false,
    boardId: 'board-1',
    broadcast: null,
    calendarHours: null,
    createMultiple: false,
    descriptionString: null,
    descriptionYjsState: null,
    draftStorageKey: DRAFT_KEY,
    endDate: undefined,
    estimationPoints: null,
    isPersonalWorkspace: false,
    isSplittable: false,
    maxSplitDurationMinutes: null,
    messages: {
      title: 'Task not saved',
      retry: 'Retry',
      description: (error) => `Draft kept. ${error ?? ''}`,
    },
    minSplitDurationMinutes: null,
    name: 'Instant task',
    notifyFailure: vi.fn(),
    onClose: vi.fn(),
    onUpdate: vi.fn(),
    priority: 'high',
    queryClient: new QueryClient(),
    selectedAssignees: [],
    selectedLabels: [],
    selectedListId: 'list-1',
    selectedProjects: [],
    setDescription: vi.fn(),
    setEndDate: vi.fn(),
    setEstimationPoints: vi.fn(),
    setIsLoading: vi.fn(),
    setIsSaving: vi.fn(),
    setName: vi.fn(),
    setPriority: vi.fn(),
    setSelectedAssignees: vi.fn(),
    setSelectedLabels: vi.fn(),
    setSelectedProjects: vi.fn(),
    setStartDate: vi.fn(),
    startDate: undefined,
    toast: vi.fn(),
    totalDuration: null,
    user: { id: 'user-1' },
    userTaskSettings: { task_auto_assign_to_self: false },
    wsId: 'ws-1',
    ...overrides,
  };
}

function boardTasks(queryClient: QueryClient) {
  return queryClient.getQueryData<Task[]>(['tasks', 'board-1']) ?? [];
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
  mockSaveScheduling.mockResolvedValue({ settings: {} });
});

describe('submitTaskCreateInBackground', () => {
  it('closes the form and shows the card before the server confirms', async () => {
    const pending = deferred<Task>();
    mockCreateTask.mockReturnValueOnce(pending.promise);
    const options = createOptions();
    options.queryClient.setQueryData(['tasks', 'board-1'], []);
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ name: 'Instant task', priority: 'high' })
    );

    const settled = submitTaskCreateInBackground(options);

    expect(settled).not.toBeNull();
    expect(options.onClose).toHaveBeenCalledOnce();
    expect(options.setName).toHaveBeenCalledWith('');
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(boardTasks(options.queryClient)).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^optimistic-/),
        name: 'Instant task',
        list_id: 'list-1',
        priority: 'high',
        _isOptimistic: true,
      }),
    ]);

    pending.resolve({
      id: 'server-task',
      name: 'Instant task',
      list_id: 'list-1',
    } as Task);
    await expect(settled).resolves.toBe(true);

    const tasks = boardTasks(options.queryClient);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toEqual(expect.objectContaining({ id: 'server-task' }));
    expect(options.toast).not.toHaveBeenCalled();
    expect(options.notifyFailure).not.toHaveBeenCalled();
    expect(countInFlightTaskCreates('board-1')).toBe(0);
  });

  it('reconciles the temp id without duplicating a row that realtime already added', async () => {
    const pending = deferred<Task>();
    mockCreateTask.mockReturnValueOnce(pending.promise);
    const options = createOptions();
    options.queryClient.setQueryData(['tasks', 'board-1'], []);

    const settled = submitTaskCreateInBackground(options);
    const serverTask = {
      id: 'server-task',
      name: 'Instant task',
      list_id: 'list-1',
    } as Task;
    options.queryClient.setQueryData<Task[]>(['tasks', 'board-1'], (tasks) => [
      ...(tasks ?? []),
      serverTask,
    ]);

    pending.resolve(serverTask);
    await settled;

    const tasks = boardTasks(options.queryClient);
    expect(tasks.map((task) => task.id)).toEqual(['server-task']);
  });

  it('rolls the card back and offers one Retry that reopens the form with the typed input', async () => {
    mockCreateTask.mockRejectedValueOnce(new Error('Network down'));
    const reopenCreate = vi.fn(() => true);
    const notifyFailure = vi.fn();
    const options = createOptions({ notifyFailure, reopenCreate });
    options.queryClient.setQueryData(['tasks', 'board-1'], []);
    const typed = {
      name: 'Instant task',
      description: { type: 'doc', content: [] },
      priority: 'high',
      selectedListId: 'list-1',
      selectedLabels: [{ id: 'label-1', name: 'Bug' }],
    };
    localStorage.setItem(DRAFT_KEY, JSON.stringify(typed));

    await expect(submitTaskCreateInBackground(options)).resolves.toBe(false);

    expect(boardTasks(options.queryClient)).toEqual([]);
    expect(options.toast).not.toHaveBeenCalled();
    expect(notifyFailure).toHaveBeenCalledOnce();
    const notice = notifyFailure.mock.calls[0]![0];
    expect(notice).toEqual(
      expect.objectContaining({
        title: 'Task not saved',
        retryLabel: 'Retry',
        description: expect.stringContaining('Network down'),
      })
    );

    notice.onRetry();

    expect(reopenCreate).toHaveBeenCalledWith(
      expect.objectContaining(typed),
      'list-1'
    );
    expect(mockCreateTask).toHaveBeenCalledOnce();
  });

  it('saves the same input again in the background when no form can reopen', async () => {
    mockCreateTask.mockRejectedValueOnce(new Error('Network down'));
    const notifyFailure = vi.fn();
    const options = createOptions({
      notifyFailure,
      reopenCreate: () => false,
    });
    options.queryClient.setQueryData(['tasks', 'board-1'], []);
    await submitTaskCreateInBackground(options);

    const pending = deferred<Task>();
    mockCreateTask.mockReturnValueOnce(pending.promise);
    notifyFailure.mock.calls[0]![0].onRetry();

    expect(boardTasks(options.queryClient)).toEqual([
      expect.objectContaining({ name: 'Instant task', _isOptimistic: true }),
    ]);
    expect(mockCreateTask).toHaveBeenLastCalledWith(
      'ws-1',
      'list-1',
      expect.objectContaining({ name: 'Instant task', priority: 'high' })
    );

    pending.resolve({
      id: 'server-task',
      name: 'Instant task',
      list_id: 'list-1',
    } as Task);
    await vi.waitFor(() =>
      expect(boardTasks(options.queryClient)).toEqual([
        expect.objectContaining({ id: 'server-task' }),
      ])
    );
  });

  it('resumes a confirmed row on retry instead of creating a duplicate', async () => {
    mockCreateTask.mockResolvedValueOnce({
      id: 'server-task',
      name: 'Instant task',
      list_id: 'list-1',
    } as Task);
    mockSaveScheduling.mockRejectedValueOnce(new Error('Scheduling failed'));
    const notifyFailure = vi.fn();
    const options = createOptions({
      notifyFailure,
      reopenCreate: () => false,
      totalDuration: 2,
    });
    options.queryClient.setQueryData(['tasks', 'board-1'], []);

    await expect(submitTaskCreateInBackground(options)).resolves.toBe(false);
    expect(boardTasks(options.queryClient)).toEqual([
      expect.objectContaining({ id: 'server-task' }),
    ]);

    notifyFailure.mock.calls[0]![0].onRetry();
    await vi.waitFor(() => expect(mockUpdateTask).toHaveBeenCalled());

    expect(mockCreateTask).toHaveBeenCalledOnce();
    expect(mockUpdateTask).toHaveBeenCalledWith(
      'ws-1',
      'server-task',
      expect.objectContaining({ name: 'Instant task' })
    );
  });

  it('ignores a repeated submit of the same input while it is saving', async () => {
    const pending = deferred<Task>();
    mockCreateTask.mockReturnValueOnce(pending.promise);
    const options = createOptions();
    options.queryClient.setQueryData(['tasks', 'board-1'], []);

    const first = submitTaskCreateInBackground(options);
    const second = submitTaskCreateInBackground(options);

    expect(second).toBeNull();
    expect(mockCreateTask).toHaveBeenCalledOnce();
    expect(boardTasks(options.queryClient)).toHaveLength(1);

    pending.resolve({
      id: 'server-task',
      name: 'Instant task',
      list_id: 'list-1',
    } as Task);
    await first;

    mockCreateTask.mockResolvedValueOnce({
      id: 'server-task-2',
      name: 'Instant task',
      list_id: 'list-1',
    } as Task);
    expect(submitTaskCreateInBackground(options)).not.toBeNull();
  });

  it('refetches the board lists only when the last concurrent create settles', async () => {
    const firstCreate = deferred<Task>();
    const secondCreate = deferred<Task>();
    mockCreateTask
      .mockReturnValueOnce(firstCreate.promise)
      .mockReturnValueOnce(secondCreate.promise);
    const queryClient = new QueryClient();
    queryClient.setQueryData(['tasks', 'board-1'], []);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    const first = submitTaskCreateInBackground(
      createOptions({ queryClient, name: 'First' })
    );
    const second = submitTaskCreateInBackground(
      createOptions({ queryClient, name: 'Second' })
    );
    expect(countInFlightTaskCreates('board-1')).toBe(2);

    firstCreate.resolve({ id: 'a', name: 'First', list_id: 'list-1' } as Task);
    await first;
    expect(invalidate).not.toHaveBeenCalledWith({
      queryKey: ['tasks', 'board-1'],
    });
    expect(
      boardTasks(queryClient)
        .map((task) => task.name)
        .sort()
    ).toEqual(['First', 'Second']);

    secondCreate.resolve({
      id: 'b',
      name: 'Second',
      list_id: 'list-1',
    } as Task);
    await second;
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['tasks', 'board-1'],
    });
  });
});

describe('restoreFailedTaskCreateDraft', () => {
  it('restores into an empty board draft when no task form is open', () => {
    expect(restoreFailedTaskCreateDraft(DRAFT_KEY, { name: 'Lost work' })).toBe(
      true
    );
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!)).toEqual({
      name: 'Lost work',
    });
  });

  it('keeps a draft the user is already writing', () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ name: 'Newer work' }));

    expect(restoreFailedTaskCreateDraft(DRAFT_KEY, { name: 'Lost work' })).toBe(
      false
    );
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!)).toEqual({
      name: 'Newer work',
    });
  });

  it('does not reopen over an open task form', () => {
    document.body.innerHTML = '<input data-task-name-input />';

    expect(restoreFailedTaskCreateDraft(DRAFT_KEY, { name: 'Lost work' })).toBe(
      false
    );
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });
});
