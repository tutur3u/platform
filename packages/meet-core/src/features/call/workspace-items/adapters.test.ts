import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  findWorkspaceItemAdapter,
  workspaceItemAdapters,
  workspaceItemLinkCommand,
} from './adapters';
import { workspaceItemFailure } from './use-workspace-items';

const listMeetWorkspaceItems = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listMeetWorkspaceItems,
}));

const wsId = '11111111-1111-4111-8111-111111111111';
const itemId = '22222222-2222-4222-8222-222222222222';

beforeEach(() => listMeetWorkspaceItems.mockReset());

describe('workspace item adapters', () => {
  it('registers Tasks then Calendar, each found by its app', () => {
    expect(workspaceItemAdapters.map((adapter) => adapter.app)).toEqual([
      'tasks',
      'calendar',
    ]);
    for (const adapter of workspaceItemAdapters)
      expect(findWorkspaceItemAdapter(adapter.app)).toBe(adapter);
    expect(findWorkspaceItemAdapter('docs')).toBeNull();
    expect(findWorkspaceItemAdapter(null)).toBeNull();
  });

  it('lists tasks through the Meet route and shares them as tasks', async () => {
    const tasks = findWorkspaceItemAdapter('tasks')!;
    listMeetWorkspaceItems.mockResolvedValue({
      wsId,
      rows: [{ itemId, title: 'Ship v1' }],
      nextCursor: 'next',
    });
    const page = await tasks.list({ meetingId: 'm1', q: 'ship' });
    expect(listMeetWorkspaceItems).toHaveBeenCalledWith(
      'm1',
      { app: 'tasks', kind: 'task', q: 'ship', cursor: undefined },
      undefined,
      undefined
    );
    expect(page).toEqual({
      wsId,
      choices: [{ itemKind: 'task', row: { itemId, title: 'Ship v1' } }],
      nextCursor: 'next',
    });
    expect(tasks.toMetadata(page.choices[0]!, wsId)).toEqual({
      app: 'tasks',
      itemKind: 'task',
      wsId,
      itemId,
    });
  });

  it('shares calendar events with their start and the agenda as the workspace', async () => {
    const calendar = findWorkspaceItemAdapter('calendar')!;
    const date = '2026-12-08T09:00:00.000Z';
    listMeetWorkspaceItems.mockResolvedValue({
      wsId,
      rows: [{ itemId, title: 'Standup', date }],
    });
    const page = await calendar.list({ meetingId: 'm1', q: '' });
    expect(listMeetWorkspaceItems.mock.calls[0]?.[1]).toMatchObject({
      app: 'calendar',
      kind: 'event',
    });
    expect(calendar.toMetadata(page.choices[0]!, wsId)).toEqual({
      app: 'calendar',
      itemKind: 'event',
      wsId,
      itemId,
      date,
    });
    expect(calendar.fixed).toEqual([
      { itemKind: 'agenda', labelKey: 'agenda' },
    ]);
    expect(
      calendar.toMetadata(
        { itemKind: 'agenda', row: { itemId: 'ignored', title: 'Agenda' } },
        wsId
      )
    ).toEqual({ app: 'calendar', itemKind: 'agenda', wsId, itemId: wsId });
  });

  it('builds the link command from the reference, never a URL', () => {
    const tasks = findWorkspaceItemAdapter('tasks')!;
    const command = workspaceItemLinkCommand(
      tasks,
      { itemKind: 'task', row: { itemId, title: 'Ship v1' } },
      wsId,
      `  ${'x'.repeat(200)}  `
    );
    expect(command).toEqual({
      action: 'link',
      activityKind: 'workspace-item',
      title: 'x'.repeat(120),
      externalResourceId: `tasks:${itemId}`,
      metadata: { app: 'tasks', itemKind: 'task', wsId, itemId },
    });
    expect(JSON.stringify(command)).not.toMatch(/https?:/);
  });

  it('maps refusals to one reason each', () => {
    expect(workspaceItemFailure({ status: 503 })).toBe('unavailable');
    expect(
      workspaceItemFailure({ status: 400, code: 'workspace_item_unavailable' })
    ).toBe('unavailable');
    expect(workspaceItemFailure({ status: 403 })).toBe('forbidden');
    expect(workspaceItemFailure({ status: 429 })).toBe('rate_limited');
    expect(workspaceItemFailure(new Error('network'))).toBe('failed');
    expect(workspaceItemFailure(undefined)).toBe('failed');
  });
});
