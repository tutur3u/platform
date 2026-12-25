import { expect, it, vi } from 'vitest';
import { saveAssignmentCompletion } from './activity';
import type { Db } from './types';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

type Check = { approval_status: string; is_completed: boolean };

// One stored result, with the filters the function relies on applied for real.
function store(check: Check | null) {
  const state = { check };
  const from = () => ({
    select: () => {
      const query = {
        eq: () => query,
        maybeSingle: async () => ({ data: state.check, error: null }),
      };
      return query;
    },
    update: (patch: Partial<Check>) => {
      let open = true;
      const query = {
        eq: () => query,
        neq: (column: keyof Check, value: string) => {
          open = state.check?.[column] !== value;
          return query;
        },
        select: async () => {
          if (!state.check || !open) return { data: [], error: null };
          Object.assign(state.check, patch);
          return { data: [{ post_id: 'post' }], error: null };
        },
      };
      return query;
    },
    upsert: (
      row: { is_completed: boolean },
      options: { ignoreDuplicates: boolean }
    ) => ({
      select: async () => {
        if (state.check && options.ignoreDuplicates)
          return { data: [], error: null };
        state.check = {
          approval_status: 'PENDING',
          is_completed: row.is_completed,
        };
        return { data: [{ post_id: 'post' }], error: null };
      },
    }),
  });
  const db = { schema: () => ({ from }) } as unknown as Db;
  const save = (completed: boolean) =>
    saveAssignmentCompletion({
      completed,
      db,
      postId: 'post',
      studentWorkspaceUserId: 'student',
    });
  return { save, state };
}

it('saves the first answer of a learner', async () => {
  const { save, state } = store(null);
  expect(await save(true)).toBe(true);
  expect(state.check?.is_completed).toBe(true);
});

it.each(['PENDING', 'REJECTED', 'SKIPPED'])(
  'changes a %s result',
  async (approval_status) => {
    const { save, state } = store({ approval_status, is_completed: false });
    expect(await save(true)).toBe(true);
    expect(state.check).toEqual({ approval_status, is_completed: true });
  }
);

it.each([true, false])(
  'keeps an approved result of %s as the teacher left it',
  async (is_completed) => {
    const { save, state } = store({
      approval_status: 'APPROVED',
      is_completed,
    });
    expect(await save(!is_completed)).toBe(false);
    expect(await save(is_completed)).toBe(true);
    expect(state.check?.is_completed).toBe(is_completed);
  }
);
