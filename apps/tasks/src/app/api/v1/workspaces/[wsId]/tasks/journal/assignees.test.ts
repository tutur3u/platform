import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assignJournalTasks, loadJournalAssigneeIds } from './assignees';

const MEMBER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const members = vi.fn();
const insert = vi.fn();
const eq = vi.fn(() => ({ in: members }));
const from = vi.fn((table: string) =>
  table === 'workspace_members' ? { select: () => ({ eq }) } : { insert }
);
const client = { from } as unknown as TypedSupabaseClient;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  members.mockResolvedValue({ data: [{ user_id: MEMBER }], error: null });
  insert.mockResolvedValue({ error: null });
});

describe('journal task assignees', () => {
  it('keeps members of the workspace, once each', async () => {
    const ids = await loadJournalAssigneeIds(client, 'ws', [
      OTHER,
      MEMBER,
      MEMBER,
      'not-an-id',
    ]);
    expect(ids).toEqual([MEMBER]);
    expect(eq).toHaveBeenCalledWith('ws_id', 'ws');
    expect(members).toHaveBeenCalledWith('user_id', [OTHER, MEMBER]);
  });

  it.each([undefined, [], [''], ['not-an-id']])(
    'looks nobody up for %j',
    async (requested) => {
      expect(await loadJournalAssigneeIds(client, 'ws', requested)).toEqual([]);
      expect(from).not.toHaveBeenCalled();
    }
  );

  it('returns null when the lookup fails', async () => {
    members.mockResolvedValue({ data: null, error: { message: 'fixture' } });
    expect(await loadJournalAssigneeIds(client, 'ws', [MEMBER])).toBeNull();
  });

  it('assigns every task to every assignee', async () => {
    await assignJournalTasks(client, [{ id: 'a' }, { id: 'b' }], [MEMBER]);
    expect(insert).toHaveBeenCalledWith([
      { task_id: 'a', user_id: MEMBER },
      { task_id: 'b', user_id: MEMBER },
    ]);
  });

  it('writes nothing without an assignee', async () => {
    await assignJournalTasks(client, [{ id: 'a' }], []);
    expect(from).not.toHaveBeenCalled();
  });
});
