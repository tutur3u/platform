import {
  buildBoardStatusActionBody,
  buildBulkTasksBody,
  buildCreateBoardBody,
  buildCreateBoardListBody,
  buildCreateBoardTaskBody,
  buildDuplicateBoardBody,
  buildMoveBoardTaskBody,
  buildPersonalPlacementBody,
  buildTaskLabelBody,
  buildUpdateBoardListBody,
  buildUpdateBoardTaskBody,
  buildUpdateTaskDescriptionBody,
  parseTaskBoardDetail,
  parseTaskBoardList,
  parseTaskBoardSummary,
  parseTaskBoardSummaryFromNested,
  parseTaskBoardTask,
  parseTaskBulkResult,
  parseTaskLabel,
  parseUserTask,
  parseUserTaskFromRpc,
} from '../index';

describe('tasks/wire model parsers', () => {
  test('parses TaskBoardSummary from summary and nested JSON, ignoring unknown fields', () => {
    const summary = parseTaskBoardSummary({
      id: ' b-1 ',
      ws_id: ' ws-1 ',
      name: '   ',
      icon: 'Kanban',
      ticket_prefix: '  MOB ',
      created_at: '2026-03-01 12:00:00.123456+00',
      archived_at: null,
      deleted_at: 'not-a-date',
      listCount: '4',
      task_count: 12.9,
      extra_server_field: { ignored: true },
    });

    expect(summary).toEqual({
      id: 'b-1',
      wsId: 'ws-1',
      name: null,
      icon: 'Kanban',
      ticketPrefix: 'MOB',
      createdAt: new Date('2026-03-01T12:00:00.123Z'),
      archivedAt: null,
      deletedAt: null,
      listCount: 4,
      taskCount: 12,
    });

    const nested = parseTaskBoardSummaryFromNested({
      id: 'b-2',
      ws_id: 'ws-1',
      name: '  Kế hoạch ',
      task_lists: [
        { id: 'l-1', tasks: [{ id: 't-1' }, { id: 't-2' }] },
        { id: 'l-2', tasks: [{ id: 't-3' }] },
        'non-object-entry',
      ],
    });
    expect(nested.name).toBe('Kế hoạch');
    expect(nested.listCount).toBe(3);
    expect(nested.taskCount).toBe(3);

    expect(() => parseTaskBoardSummary({ id: ' ', ws_id: 'ws-1' })).toThrow();
    expect(() => parseTaskBoardSummary({ id: 'b-1', ws_id: null })).toThrow();
    expect(() => parseTaskBoardSummary('not-an-object')).toThrow();
  });

  test('parses TaskBoardList with flexible position and taskCount fallbacks', () => {
    const list = parseTaskBoardList({
      id: ' l-1 ',
      board_id: ' b-1 ',
      name: '  Đang làm ',
      status: ' active ',
      color: ' BLUE ',
      position: '3',
      taskCount: '7',
      unknownField: 42,
    });

    expect(list).toEqual({
      id: 'l-1',
      boardId: 'b-1',
      name: 'Đang làm',
      status: 'active',
      color: 'BLUE',
      position: 3,
      archived: false,
      taskCount: 7,
    });

    expect(() => parseTaskBoardList({ id: 'l-1' })).toThrow();
  });

  test('parses TaskBoardTask nested relations, fallback IDs, external links, and virtual assignees', () => {
    const task = parseTaskBoardTask({
      id: ' t-1 ',
      list_id: ' l-1 ',
      display_number: 42.7,
      sort_key: 1000000,
      is_personal_external: true,
      name: '  Fix bug  ',
      description: '  desc  ',
      priority: ' high ',
      completed: false,
      start_date: '2026-06-01T00:00:00.000Z',
      end_date: '2026-06-02T23:59:59.999Z',
      assignees: [
        {
          user: {
            id: ' u-1 ',
            display_name: '  Minh  ',
            email: 'm@example.com',
          },
        },
        { id: 'u-2', display_name: 'Lan' },
        { user: { id: '  ' } },
      ],
      labels: [{ label: { id: 'lbl-1', name: 'Urgent', color: '#EF4444' } }],
      project_ids: [' p-1 ', 'p-1', '', 99],
      relationship_summary: {
        parent_task_id: '  t-parent  ',
        child_count: 2,
        blocked_by_count: 1,
      },
      needs_user: true,
      needs_user_reason: '  Approval  ',
      task_resources: [
        { kind: ' PR ', url: ' https://example.com/pr/1 ', title: 'PR #1' },
        { url: 'https://example.com/doc', label: 'Fallback Label' },
        { url: '   ' },
      ],
      agent_assignees: [
        { key: 'agent-b', display_name: 'Second', position: 2 },
        { key: 'agent-a', display_name: 'First', position: 0 },
        { key: '   ', display_name: '' },
      ],
      extra: 'ignored',
    });

    expect(task.id).toBe('t-1');
    expect(task.listId).toBe('l-1');
    expect(task.displayNumber).toBe(42);
    expect(task.isPersonalExternal).toBe(true);
    expect(task.assigneeIds).toEqual(['u-1', 'u-2']);
    expect(task.assignees.map((a) => a.displayName)).toEqual(['Minh', 'Lan']);
    expect(task.labelIds).toEqual(['lbl-1']);
    expect(task.projectIds).toEqual(['p-1']);
    expect(task.projects).toEqual([{ id: 'p-1', name: null }]);
    expect(task.relationshipSummary).toEqual({
      parentTaskId: 't-parent',
      childCount: 2,
      blockedByCount: 1,
      blockingCount: 0,
      relatedCount: 0,
    });
    expect(task.externalLinks).toEqual([
      { kind: 'pr', url: 'https://example.com/pr/1', label: 'PR #1' },
      { kind: 'link', url: 'https://example.com/doc', label: 'Fallback Label' },
    ]);
    expect(task.virtualAssignees).toEqual([
      { key: 'agent-a', displayName: 'First', position: 0 },
      { key: 'agent-b', displayName: 'Second', position: 2 },
    ]);
  });

  test('parses TaskBoardDetail defaults, TaskLabel, TaskBulkResult, and UserTask', () => {
    const detail = parseTaskBoardDetail({
      id: 'b-1',
      ws_id: 'ws-1',
      members: [{ id: 'u-1', full_name: 'Nguyen Van A' }],
      projects: [{ id: 'p-1', name: 'Core' }],
    });
    expect(detail.allowZeroEstimates).toBe(true);
    expect(detail.extendedEstimation).toBe(false);
    expect(detail.members[0]?.displayName).toBe('Nguyen Van A');
    expect(detail.projects[0]?.createdAt.getTime()).toBe(0);

    const label = parseTaskLabel({
      id: 'lbl-1',
      ws_id: 'ws-1',
      name: '  Raw Name  ',
      color: '#3B82F6',
    });
    expect(label.name).toBe('  Raw Name  ');
    expect(() =>
      parseTaskLabel({ id: 'lbl-1', ws_id: 'ws-1', name: ' ', color: '#fff' })
    ).toThrow();

    const bulk = parseTaskBulkResult({
      successCount: 1,
      taskIds: ['t-1', 't-2', 123],
      succeededTaskIds: ['t-1'],
      failures: [
        { taskId: '  ', error: null },
        { taskId: 't-2', error: 'Forbidden' },
      ],
      taskMetaById: {
        't-1': { list_id: 'l-2', completed_at: '2026-06-01T00:00:00.000Z' },
      },
    });
    expect(bulk.failCount).toBe(2);
    expect(bulk.taskIds).toEqual(['t-1', 't-2']);
    expect(bulk.failures).toEqual([
      { taskId: 'unknown', error: 'Unknown error' },
      { taskId: 't-2', error: 'Forbidden' },
    ]);
    expect(bulk.taskMetaById['t-1']?.listId).toBe('l-2');

    const userTask = parseUserTask({
      id: 'ut-1',
      name: 'Task',
      completed: false,
      completed_at: '2026-06-01T00:00:00.000Z',
      list: {
        id: 'l-1',
        deleted: true,
        board: {
          id: 'b-1',
          workspaces: { id: 'ws-1', name: 'Personal', personal: true },
        },
      },
    });
    expect(userTask.completed).toBe(true);
    expect(userTask.list?.archived).toBe(true);
    expect(userTask.list?.board?.workspace?.personal).toBe(true);

    const rpcTask = parseUserTaskFromRpc({
      task_id: 'rpc-1',
      task_name: 'Legacy',
      task_completed_at: '2026-06-01T00:00:00.000Z',
    });
    expect(rpcTask.id).toBe('rpc-1');
    expect(rpcTask.completed).toBe(true);
  });
});

describe('tasks/wire request body builders', () => {
  test('builds board and list payloads with exact Dart field names', () => {
    expect(buildCreateBoardBody({ name: 'Sprint' })).toEqual({
      name: 'Sprint',
      icon: null,
    });
    expect(
      buildDuplicateBoardBody({
        targetWorkspaceId: 'ws-1',
        newBoardName: '  Copy  ',
      })
    ).toEqual({
      targetWorkspaceId: 'ws-1',
      newBoardName: 'Copy',
    });
    expect(
      buildDuplicateBoardBody({
        targetWorkspaceId: 'ws-1',
        newBoardName: '   ',
      })
    ).toEqual({
      targetWorkspaceId: 'ws-1',
    });

    expect(buildBoardStatusActionBody('archive')).toEqual({ archived: true });
    expect(buildBoardStatusActionBody('unarchive')).toEqual({
      archived: false,
    });
    expect(buildBoardStatusActionBody('delete')).toEqual({ deleted: true });
    expect(buildBoardStatusActionBody('restore')).toEqual({ restore: true });

    expect(
      buildCreateBoardListBody({ name: 'Todo', status: 'bogus', color: 'neon' })
    ).toEqual({
      name: 'Todo',
      status: 'active',
      color: 'BLUE',
    });
    expect(buildUpdateBoardListBody({ position: 2, deleted: false })).toEqual({
      position: 2,
      deleted: false,
    });
    expect(() => buildUpdateBoardListBody({})).toThrow();
  });

  test('builds create/update/move/bulk task and label payloads', () => {
    const createBody = buildCreateBoardTaskBody({
      listId: 'l-1',
      name: 'Ship',
      startDay: { year: 2026, month: 12, day: 25 },
      endDay: { year: 2026, month: 12, day: 25 },
      timeZone: 'Asia/Ho_Chi_Minh',
      labelIds: ['lbl-1'],
    });
    expect(createBody).toEqual({
      name: 'Ship',
      listId: 'l-1',
      description: null,
      priority: null,
      start_date: '2026-12-24T17:00:00.000Z',
      end_date: '2026-12-25T16:59:59.999Z',
      estimation_points: null,
      label_ids: ['lbl-1'],
    });

    expect(buildMoveBoardTaskBody('l-2')).toEqual({ list_id: 'l-2' });
    expect(
      buildPersonalPlacementBody({
        boardId: 'pb-1',
        listId: 'pl-1',
        sortKey: 500,
        previousTaskId: 't-prev',
      })
    ).toEqual({
      personal_board_id: 'pb-1',
      personal_list_id: 'pl-1',
      personal_sort_key: 500,
      previous_task_id: 't-prev',
    });

    expect(
      buildUpdateBoardTaskBody({ name: 'Renamed', clearEndDate: true })
    ).toEqual({
      name: 'Renamed',
      end_date: null,
    });
    expect(() =>
      buildUpdateBoardTaskBody({
        endDay: { year: 2026, month: 12, day: 25 },
      })
    ).toThrow('timeZone is required');
    expect(
      buildUpdateBoardTaskBody({
        endDay: { year: 2026, month: 12, day: 25 },
        timeZone: 'Asia/Ho_Chi_Minh',
      })
    ).toEqual({
      end_date: '2026-12-25T16:59:59.999Z',
    });
    expect(() =>
      buildUpdateBoardTaskBody({ priority: 'high', clearPriority: true })
    ).toThrow();
    expect(() => buildUpdateBoardTaskBody({})).toThrow();

    expect(
      buildUpdateTaskDescriptionBody({
        description: '{"type":"doc"}',
        descriptionYjsState: [1, 2, 3],
      })
    ).toEqual({
      description: '{"type":"doc"}',
      description_yjs_state: [1, 2, 3],
    });

    expect(
      buildBulkTasksBody([' t-1 ', 't-2', 't-1', ' '], {
        type: 'move_to_list',
        listId: 'l-9',
        targetBoardId: 'b-2',
      })
    ).toEqual({
      taskIds: ['t-1', 't-2'],
      operation: {
        type: 'move_to_list',
        listId: 'l-9',
        targetBoardId: 'b-2',
      },
    });
    expect(() =>
      buildBulkTasksBody(['  '], { type: 'clear_labels' })
    ).toThrow();

    expect(buildTaskLabelBody({ name: 'Bug', color: 'ffef4444' })).toEqual({
      name: 'Bug',
      color: '#EF4444',
    });
    expect(() => buildTaskLabelBody({ name: 'Bug', color: 'bad' })).toThrow();
  });
});
