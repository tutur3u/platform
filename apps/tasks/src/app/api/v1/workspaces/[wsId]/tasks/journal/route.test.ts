import { beforeEach, describe, expect, it, vi } from 'vitest';

const ASSIGNEE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FOREIGN_ASSIGNEE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const getUser = vi.fn();
const resolveSession = vi.fn();
const workspaceMemberMaybeSingle = vi.fn();
const workspaceAssigneesIn = vi.fn();
const workspaceAssigneesEq = vi.fn(() => ({ in: workspaceAssigneesIn }));
const listMaybeSingle = vi.fn();
const firstTaskMaybeSingle = vi.fn();
const tasksInsertSelect = vi.fn();
const tasksInsert = vi.fn(() => ({
  select: tasksInsertSelect,
}));
const workspaceLabelsEq = vi.fn();
const workspaceTaskLabelSingle = vi.fn();
const taskProjectsEq = vi.fn();
const taskProjectTasksInsert = vi.fn();
const taskLabelsInsert = vi.fn();
const taskAssigneesInsert = vi.fn();
const resolvePlanModel = vi.fn();
const checkAiCredits = vi.fn();
const generateObject = vi.fn();
const normalizeWorkspaceId = vi.fn();

const createQueryBuilder = (resolver: ReturnType<typeof vi.fn>) => ({
  eq: vi.fn(() => ({
    eq: vi.fn(() => ({
      maybeSingle: resolver,
    })),
  })),
});

const userClient = {
  auth: {
    getUser,
  },
  from: vi.fn((table: string) => {
    switch (table) {
      case 'workspace_members':
        return {
          select: vi.fn(() => createQueryBuilder(workspaceMemberMaybeSingle)),
        };
      case 'task_lists':
        return {
          select: vi.fn(() => createQueryBuilder(listMaybeSingle)),
        };
      case 'tasks':
        return {
          insert: tasksInsert,
        };
      case 'workspace_task_labels':
        return {
          select: vi.fn(() => ({
            eq: workspaceLabelsEq,
          })),
        };
      case 'task_labels':
        return {
          insert: taskLabelsInsert,
        };
      case 'task_assignees':
        return {
          insert: taskAssigneesInsert,
        };
      case 'task_project_tasks':
        return {
          insert: taskProjectTasksInsert,
        };
      default:
        throw new Error(`Unexpected table: ${table}`);
    }
  }),
};

const adminClient = {
  from: vi.fn((table: string) => {
    switch (table) {
      case 'task_lists':
        return {
          select: vi.fn(() => createQueryBuilder(listMaybeSingle)),
        };
      case 'tasks':
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              is: vi.fn(() => ({
                order: vi.fn(() => ({
                  limit: vi.fn(() => ({
                    maybeSingle: firstTaskMaybeSingle,
                  })),
                })),
              })),
            })),
          })),
          insert: tasksInsert,
        };
      case 'workspace_task_labels':
        return {
          select: vi.fn(() => ({
            eq: workspaceLabelsEq,
          })),
          insert: vi.fn(() => ({
            select: vi.fn(() => ({
              single: workspaceTaskLabelSingle,
            })),
          })),
        };
      case 'workspace_members':
        return {
          select: vi.fn(() => ({ eq: workspaceAssigneesEq })),
        };
      case 'task_projects':
        return {
          select: vi.fn(() => ({
            eq: taskProjectsEq,
          })),
        };
      case 'task_labels':
        return {
          insert: taskLabelsInsert,
        };
      case 'task_project_tasks':
        return {
          insert: taskProjectTasksInsert,
        };
      case 'task_assignees':
        return {
          insert: taskAssigneesInsert,
        };
      default:
        throw new Error(`Unexpected admin table: ${table}`);
    }
  }),
};

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(adminClient)),
  createClient: vi.fn(() => Promise.resolve(userClient)),
}));

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: (
    ...args: Parameters<typeof resolveSession>
  ) => resolveSession(...args),
}));

vi.mock('@tuturuuu/utils/workspace-helper', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@tuturuuu/utils/workspace-helper')>();
  return {
    ...actual,
    normalizeWorkspaceId: (...args: Parameters<typeof normalizeWorkspaceId>) =>
      normalizeWorkspaceId(...args),
  };
});

vi.mock('@tuturuuu/ai/credits/resolve-plan-model', () => ({
  PlanModelResolutionError: class PlanModelResolutionError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
  resolvePlanModel: (...args: Parameters<typeof resolvePlanModel>) =>
    resolvePlanModel(...args),
}));

vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: (...args: Parameters<typeof checkAiCredits>) =>
    checkAiCredits(...args),
  deductAiCredits: vi.fn(),
}));

vi.mock('ai', () => {
  return {
    NoObjectGeneratedError: class NoObjectGeneratedError extends Error {
      usage?: unknown;

      static isInstance(error: unknown) {
        return error instanceof NoObjectGeneratedError;
      }
    },
    generateObject: (...args: Parameters<typeof generateObject>) =>
      generateObject(...args),
  };
});

function mockJournalWorkspaceAccess() {
  normalizeWorkspaceId.mockResolvedValue('ws-1');
  resolveSession.mockResolvedValue({
    user: { id: 'user-1', email: 'dev@example.com' },
    authError: null,
    supabase: userClient,
  });
  workspaceMemberMaybeSingle.mockResolvedValue({
    data: { type: 'MEMBER' },
    error: null,
  });
  listMaybeSingle.mockResolvedValue({
    data: { id: 'list-1', name: 'Inbox' },
    error: null,
  });
}

describe('task journal route', () => {
  beforeEach(() => {
    getUser.mockReset();
    resolveSession.mockReset();
    workspaceMemberMaybeSingle.mockReset();
    workspaceAssigneesIn.mockReset();
    workspaceAssigneesEq.mockClear();
    listMaybeSingle.mockReset();
    firstTaskMaybeSingle.mockReset();
    firstTaskMaybeSingle.mockResolvedValue({
      data: { sort_key: 1000 },
      error: null,
    });
    tasksInsert.mockClear();
    tasksInsertSelect.mockReset();
    workspaceLabelsEq.mockReset();
    workspaceTaskLabelSingle.mockReset();
    taskProjectsEq.mockReset();
    taskProjectTasksInsert.mockReset();
    taskProjectTasksInsert.mockResolvedValue({
      error: null,
    });
    taskLabelsInsert.mockReset();
    taskLabelsInsert.mockResolvedValue({
      error: null,
    });
    taskAssigneesInsert.mockReset();
    taskAssigneesInsert.mockResolvedValue({
      error: null,
    });
    resolvePlanModel.mockReset();
    checkAiCredits.mockReset();
    generateObject.mockReset();
    normalizeWorkspaceId.mockReset();
    userClient.from.mockClear();
    adminClient.from.mockClear();
  });

  it('rejects task creation before list lookup when the user lacks workspace access', async () => {
    normalizeWorkspaceId.mockResolvedValue('ws-1');
    resolveSession.mockResolvedValue({
      user: { id: 'user-1', email: 'dev@example.com' },
      authError: null,
      supabase: userClient,
    });
    workspaceMemberMaybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });

    const { POST } =
      await import('@/app/api/v1/workspaces/[wsId]/tasks/journal/route');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/tasks/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry: 'Follow up with the customer this week',
          listId: 'list-1',
          tasks: [
            {
              title: 'Follow up customer',
              description: null,
              priority: null,
              labels: [],
              dueDate: null,
              estimationPoints: null,
              projectIds: [],
            },
          ],
        }),
      }),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: 'Workspace access denied',
    });
    expect(resolveSession).toHaveBeenCalledWith(userClient);
    expect(getUser).not.toHaveBeenCalled();
    expect(adminClient.from).not.toHaveBeenCalled();
    expect(listMaybeSingle).not.toHaveBeenCalled();
    expect(tasksInsert).not.toHaveBeenCalled();
    expect(taskLabelsInsert).not.toHaveBeenCalled();
    expect(taskProjectTasksInsert).not.toHaveBeenCalled();
    expect(taskAssigneesInsert).not.toHaveBeenCalled();
    expect(resolvePlanModel).not.toHaveBeenCalled();
    expect(checkAiCredits).not.toHaveBeenCalled();
    expect(generateObject).not.toHaveBeenCalled();
  });

  it('saves reviewed tasks without re-running AI resolution or credit checks', async () => {
    mockJournalWorkspaceAccess();
    tasksInsertSelect.mockResolvedValue({
      data: [
        {
          id: 'task-1',
          name: 'Follow up customer',
          description: null,
          priority: null,
          completed: false,
          sort_key: 500,
          start_date: null,
          end_date: null,
          created_at: '2026-04-21T10:00:00.000Z',
          list_id: 'list-1',
          task_lists: {
            id: 'list-1',
            name: 'Inbox',
            board_id: 'board-1',
            workspace_boards: {
              id: 'board-1',
              name: 'Board',
              ws_id: 'ws-1',
            },
          },
        },
      ],
      error: null,
    });
    workspaceLabelsEq.mockResolvedValue({
      data: [],
      error: null,
    });
    taskProjectsEq.mockResolvedValue({
      data: [],
      error: null,
    });

    workspaceAssigneesIn.mockResolvedValue({
      data: [{ user_id: ASSIGNEE_ID }],
      error: null,
    });

    const { POST } =
      await import('@/app/api/v1/workspaces/[wsId]/tasks/journal/route');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/tasks/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry: 'Follow up with the customer this week',
          listId: 'list-1',
          tasks: [
            {
              title: 'Follow up customer',
              description: null,
              priority: null,
              labels: [],
              dueDate: null,
              estimationPoints: null,
              projectIds: [],
            },
          ],
          generatedWithAI: true,
          assigneeIds: [ASSIGNEE_ID, ASSIGNEE_ID.toUpperCase()],
          generateDescriptions: false,
          generatePriority: false,
          generateLabels: false,
        }),
      }),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      metadata: {
        generatedWithAI: true,
        totalTasks: 1,
      },
      tasks: [
        {
          id: 'task-1',
          name: 'Follow up customer',
          sort_key: 500,
        },
      ],
    });
    expect(resolvePlanModel).not.toHaveBeenCalled();
    expect(checkAiCredits).not.toHaveBeenCalled();
    expect(generateObject).not.toHaveBeenCalled();
    expect(tasksInsertSelect).toHaveBeenCalledTimes(1);
    expect(tasksInsert).toHaveBeenCalledWith([
      expect.objectContaining({
        name: 'Follow up customer',
        sort_key: 500,
      }),
    ]);
    expect(adminClient.from).toHaveBeenCalledWith('tasks');
    expect(userClient.from).not.toHaveBeenCalledWith('tasks');
    expect(workspaceAssigneesEq).toHaveBeenCalledWith('ws_id', 'ws-1');
    expect(workspaceAssigneesIn).toHaveBeenCalledWith('user_id', [ASSIGNEE_ID]);
    expect(taskAssigneesInsert).toHaveBeenCalledWith([
      { task_id: 'task-1', user_id: ASSIGNEE_ID },
    ]);
  });

  it.each([
    {
      name: 'assigns a member after',
      assigneeIds: [ASSIGNEE_ID],
      lookup: { data: [{ user_id: ASSIGNEE_ID }], error: null },
      status: 201,
    },
    {
      name: 'rejects a batch containing a non-member assignee before',
      assigneeIds: [ASSIGNEE_ID, FOREIGN_ASSIGNEE_ID],
      lookup: { data: [{ user_id: ASSIGNEE_ID }], error: null },
      status: 400,
      error: 'Invalid assignee IDs provided',
    },
    {
      name: 'rejects a batch where nobody is a member before',
      assigneeIds: [ASSIGNEE_ID],
      lookup: { data: [], error: null },
      status: 400,
      error: 'Invalid assignee IDs provided',
    },
    {
      name: 'fails closed when the assignee membership lookup fails before',
      assigneeIds: [ASSIGNEE_ID, FOREIGN_ASSIGNEE_ID],
      lookup: { data: null, error: { message: 'Membership lookup failed' } },
      status: 500,
      error: 'Failed to validate task assignees',
    },
  ])('$name inserting tasks', async (scenario) => {
    mockJournalWorkspaceAccess();
    workspaceAssigneesIn.mockResolvedValue(scenario.lookup);
    workspaceLabelsEq.mockResolvedValue({ data: [], error: null });
    taskProjectsEq.mockResolvedValue({ data: [], error: null });
    tasksInsertSelect.mockResolvedValue({
      data: [{ id: 'task-1' }],
      error: null,
    });

    const { POST } =
      await import('@/app/api/v1/workspaces/[wsId]/tasks/journal/route');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/tasks/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry: 'Follow up with the customer this week',
          listId: 'list-1',
          tasks: [{ title: 'Follow up customer' }],
          assigneeIds: scenario.assigneeIds,
        }),
      }),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    const saved = scenario.status === 201;
    expect(response.status).toBe(scenario.status);
    if (!saved) {
      expect(await response.json()).toEqual({ error: scenario.error });
    }
    expect(workspaceAssigneesEq).toHaveBeenCalledWith('ws_id', 'ws-1');
    expect(workspaceAssigneesIn).toHaveBeenCalledWith(
      'user_id',
      scenario.assigneeIds
    );
    expect(tasksInsert).toHaveBeenCalledTimes(saved ? 1 : 0);
    expect(taskAssigneesInsert.mock.calls).toEqual(
      saved ? [[[{ task_id: 'task-1', user_id: ASSIGNEE_ID }]]] : []
    );
  });

  it.each([
    {
      name: 'rejects global journal label IDs from another workspace before task insertion',
      labelIds: ['foreign-label'],
      labels: [],
    },
    {
      name: 'rejects reviewed task label IDs from another workspace before task insertion',
      labelIds: undefined,
      labels: [{ id: 'foreign-label', name: 'Foreign' }],
    },
  ])('$name', async ({ labelIds, labels }) => {
    mockJournalWorkspaceAccess();
    workspaceLabelsEq.mockResolvedValue({
      data: [{ id: 'local-label', name: 'Local', color: 'blue' }],
      error: null,
    });

    const { POST } =
      await import('@/app/api/v1/workspaces/[wsId]/tasks/journal/route');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/tasks/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry: 'Follow up with the customer this week',
          listId: 'list-1',
          ...(labelIds ? { labelIds } : {}),
          tasks: [
            {
              title: 'Follow up customer',
              description: null,
              priority: null,
              labels,
              dueDate: null,
              estimationPoints: null,
              projectIds: [],
            },
          ],
        }),
      }),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid label IDs provided',
      details: {
        invalidLabelIds: ['foreign-label'],
        message: 'One or more label IDs do not belong to this workspace',
      },
    });
    expect(tasksInsert).not.toHaveBeenCalled();
    expect(taskLabelsInsert).not.toHaveBeenCalled();
  });

  it('loads workspace projects through the admin client after workspace access passes', async () => {
    normalizeWorkspaceId.mockResolvedValue('ws-1');
    resolveSession.mockResolvedValue({
      user: { id: 'user-1', email: 'dev@example.com' },
      authError: null,
      supabase: userClient,
    });
    workspaceMemberMaybeSingle.mockResolvedValue({
      data: { type: 'MEMBER' as const },
      error: null,
    });
    listMaybeSingle.mockResolvedValue({
      data: {
        id: 'list-1',
        name: 'Inbox',
      },
      error: null,
    });
    taskProjectsEq.mockResolvedValue({
      data: [{ id: 'project-1' }],
      error: null,
    });
    taskProjectTasksInsert.mockResolvedValue({
      error: null,
    });
    tasksInsertSelect.mockResolvedValue({
      data: [
        {
          id: 'task-1',
          name: 'Follow up customer',
          description: null,
          priority: null,
          completed: false,
          start_date: null,
          end_date: null,
          created_at: '2026-04-21T10:00:00.000Z',
          list_id: 'list-1',
          task_lists: {
            id: 'list-1',
            name: 'Inbox',
            board_id: 'board-1',
            workspace_boards: {
              id: 'board-1',
              name: 'Board',
              ws_id: 'ws-1',
            },
          },
        },
      ],
      error: null,
    });
    workspaceLabelsEq.mockResolvedValue({
      data: [],
      error: null,
    });

    const { POST } =
      await import('@/app/api/v1/workspaces/[wsId]/tasks/journal/route');
    const response = await POST(
      new Request('http://localhost/api/v1/workspaces/ws-1/tasks/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry: 'Follow up with the customer this week',
          listId: 'list-1',
          tasks: [
            {
              title: 'Follow up customer',
              description: null,
              priority: null,
              labels: [],
              dueDate: null,
              estimationPoints: null,
              projectIds: ['project-1'],
            },
          ],
        }),
      }),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(201);
    expect(adminClient.from).toHaveBeenCalledWith('task_projects');
    expect(userClient.from).not.toHaveBeenCalledWith('task_projects');
  });

  it('normalizes personal workspace aliases before verifying list access', async () => {
    mockJournalWorkspaceAccess();
    tasksInsertSelect.mockResolvedValue({
      data: [],
      error: null,
    });
    workspaceLabelsEq.mockResolvedValue({
      data: [],
      error: null,
    });
    taskProjectsEq.mockResolvedValue({
      data: [],
      error: null,
    });

    const { POST } =
      await import('@/app/api/v1/workspaces/[wsId]/tasks/journal/route');
    await POST(
      new Request('http://localhost/api/v1/workspaces/personal/tasks/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry: 'Follow up with the customer this week',
          listId: 'list-1',
          tasks: [
            {
              title: 'Follow up customer',
              description: null,
              priority: null,
              labels: [],
              dueDate: null,
              estimationPoints: null,
              projectIds: [],
            },
          ],
        }),
      }),
      { params: Promise.resolve({ wsId: 'personal' }) }
    );

    expect(resolveSession).toHaveBeenCalledWith(userClient);
    expect(getUser).not.toHaveBeenCalled();
    expect(normalizeWorkspaceId).toHaveBeenCalledWith('personal', userClient);
  });
  it.each([
    { user: null, authError: null },
    { user: { id: 'user-1' }, authError: new Error('Invalid session') },
  ])(
    'rejects invalid session resolution before workspace access: %s',
    async (resolution) => {
      resolveSession.mockResolvedValue({ ...resolution, supabase: userClient });
      const { POST } =
        await import('@/app/api/v1/workspaces/[wsId]/tasks/journal/route');
      const response = await POST(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/journal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry: 'Draft', listId: 'list-1', tasks: [] }),
        }),
        { params: Promise.resolve({ wsId: 'ws-1' }) }
      );
      expect(response.status).toBe(401);
      expect(resolveSession).toHaveBeenCalledWith(userClient);
      expect(getUser).not.toHaveBeenCalled();
      expect(normalizeWorkspaceId).not.toHaveBeenCalled();
      expect(workspaceMemberMaybeSingle).not.toHaveBeenCalled();
      expect(userClient.from).not.toHaveBeenCalled();
      expect(adminClient.from).not.toHaveBeenCalled();
      expect(listMaybeSingle).not.toHaveBeenCalled();
      expect(tasksInsert).not.toHaveBeenCalled();
      expect(taskLabelsInsert).not.toHaveBeenCalled();
      expect(taskProjectTasksInsert).not.toHaveBeenCalled();
      expect(taskAssigneesInsert).not.toHaveBeenCalled();
      expect(resolvePlanModel).not.toHaveBeenCalled();
      expect(checkAiCredits).not.toHaveBeenCalled();
      expect(generateObject).not.toHaveBeenCalled();
    }
  );
});
