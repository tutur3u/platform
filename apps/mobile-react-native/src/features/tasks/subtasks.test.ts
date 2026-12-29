import {
  attachableTasks,
  loadSubtasks,
  progressLabel,
  subtaskProgress,
  type TaskFamily,
} from './subtasks';

const child = { id: 'c', name: 'Child', completed: true };
const candidate = { id: 'new', name: 'Existing task' };
const parent = { id: 'p', name: 'Parent' };
const root = { id: 'root', name: 'Root' };
const edge = {
  source_task_id: 'p',
  target_task_id: 'c',
  type: 'parent_child',
};

async function setup() {
  const client = {
    getWorkspaceTaskRelationships: jest.fn(
      async (_ws: string, id: string): Promise<TaskFamily> =>
        id === 'p'
          ? { parentTask: root, childTasks: [child] }
          : { parentTask: null, childTasks: [] }
    ),
    createWorkspaceTaskRelationship: jest.fn(async () => ({})),
    deleteWorkspaceTaskRelationship: jest.fn(async () => ({ success: true })),
    updateWorkspaceTask: jest.fn(async () => ({})),
  };
  const refresh = jest.fn(async () => {});
  const canEdit = jest.fn((id: string) => id !== 'locked');
  const detail = await loadSubtasks(client, 'ws', 'p', {
    canEdit,
    refresh,
    candidates: [
      parent,
      root,
      child,
      { id: 'locked', name: 'View only' },
      candidate,
      candidate,
    ],
  });
  if (!detail.onChange) throw new Error('Missing actions');
  return { client, refresh, canEdit, detail, change: detail.onChange };
}

test('counts only completed children and omits empty progress', () => {
  const progress = subtaskProgress([child, candidate]);
  expect(progressLabel('en', progress)).toBe('Subtasks 1/2');
  expect(progressLabel('vi', progress)).toBe('Công việc con 1/2');
  expect(progressLabel('en', subtaskProgress([]))).toBeUndefined();
});

test('attaches only eligible existing tasks with the parent as source', async () => {
  const { client, change, detail, refresh } = await setup();
  expect(attachableTasks(detail)).toEqual([candidate]);
  await change({ action: 'attach', childId: 'new' });
  expect(client.createWorkspaceTaskRelationship).toHaveBeenCalledWith(
    'ws',
    'p',
    { ...edge, target_task_id: 'new' }
  );
  expect(refresh).toHaveBeenCalledWith('ws', ['p', 'new']);
});

test('rejects a second parent and indirect cycles before writing', async () => {
  const { client, change } = await setup();
  const read = client.getWorkspaceTaskRelationships;
  read.mockResolvedValueOnce({ parentTask: root, childTasks: [] });
  const attach = () => change({ action: 'attach', childId: 'new' });
  await expect(attach()).rejects.toThrow('already has a parent');
  read.mockResolvedValueOnce({ parentTask: null, childTasks: [] });
  read.mockResolvedValueOnce({ parentTask: candidate, childTasks: [] });
  await expect(attach()).rejects.toThrow('Circular');
  expect(client.createWorkspaceTaskRelationship).not.toHaveBeenCalled();
});

test('reopens only the child and detaches only the relationship', async () => {
  const { client, change, refresh } = await setup();
  await change({ action: 'complete', childId: 'c', completed: false });
  expect(client.updateWorkspaceTask).toHaveBeenCalledWith('ws', 'c', {
    completed: false,
  });
  await change({ action: 'detach', childId: 'c' });
  expect(client.deleteWorkspaceTaskRelationship).toHaveBeenCalledWith(
    'ws',
    'p',
    edge
  );
  expect(client.updateWorkspaceTask).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledWith('ws', ['p', 'c']);
});

test('reconciles uncertain writes once and respects revoked access', async () => {
  const { client, change, canEdit, refresh } = await setup();
  client.createWorkspaceTaskRelationship.mockRejectedValueOnce(
    new Error('lost')
  );
  await expect(change({ action: 'attach', childId: 'new' })).rejects.toThrow(
    'lost'
  );
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(client.createWorkspaceTaskRelationship).toHaveBeenCalledTimes(1);
  expect(client.updateWorkspaceTask).not.toHaveBeenCalled();
  canEdit.mockReturnValue(false);
  await expect(change({ action: 'detach', childId: 'c' })).rejects.toThrow();
  expect(client.deleteWorkspaceTaskRelationship).not.toHaveBeenCalled();
  const view = await loadSubtasks(client, 'ws', 'p');
  expect(view.onChange).toBeUndefined();
});
