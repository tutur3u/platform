import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assignJournalTasks,
  journalAssigneeIdsSchema,
  loadJournalAssigneeIds,
} from './assignees';

const MEMBER = 'aaaaaaaa-1111-4111-8111-111111111111';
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
  it('accepts members of the workspace, once each', async () => {
    expect(
      await loadJournalAssigneeIds(client, 'ws', [MEMBER, MEMBER.toUpperCase()])
    ).toEqual({ kind: 'ok', assigneeIds: [MEMBER] });
    expect(eq).toHaveBeenCalledWith('ws_id', 'ws');
    expect(members).toHaveBeenCalledWith('user_id', [MEMBER]);
  });

  it('refuses the request when anyone is outside the workspace', async () => {
    expect(await loadJournalAssigneeIds(client, 'ws', [OTHER, MEMBER])).toEqual(
      {
        kind: 'error',
        status: 400,
        body: { error: 'Invalid assignee IDs provided' },
      }
    );
    expect(eq).toHaveBeenCalledWith('ws_id', 'ws');
    expect(members).toHaveBeenCalledWith('user_id', [OTHER, MEMBER]);
  });

  it.each([undefined, []])('looks nobody up for %j', async (requested) => {
    expect(await loadJournalAssigneeIds(client, 'ws', requested)).toEqual({
      kind: 'ok',
      assigneeIds: [],
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('fails when the lookup fails', async () => {
    members.mockResolvedValue({ data: null, error: { message: 'fixture' } });
    expect(await loadJournalAssigneeIds(client, 'ws', [MEMBER])).toEqual({
      kind: 'error',
      status: 500,
      body: { error: 'Failed to validate task assignees' },
    });
  });

  it.each([
    [[''], false],
    [['not-an-id'], false],
    [Array(101).fill(MEMBER), false],
    [Array(100).fill(MEMBER), true],
  ])('takes at most 100 well-formed ids (case %#)', (ids, accepted) => {
    expect(journalAssigneeIdsSchema.safeParse(ids).success).toBe(accepted);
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
