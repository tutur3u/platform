import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  rule: {} as Record<string, unknown>,
  selectors: {} as Record<string, Record<string, unknown>[]>,
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: any[]) => unknown) =>
    (request: Request, params: unknown) =>
      handler(request, { supabase: {}, user: { id: 'user-1' } }, params),
}));

vi.mock('../_lib', async (importOriginal) => {
  const from = (table: string) => {
    let read = () => ({ ...db.rule });
    const query: Record<string, any> = {
      delete: () => {
        // The database trigger switches the rule off for a deleted selector.
        if (db.selectors[table]?.length)
          Object.assign(db.rule, {
            disabled_reason: 'selector_deleted',
            enabled: false,
          });
        db.selectors[table] = [];
        return query;
      },
      eq: () => query,
      insert: async (rows: Row[]) => {
        db.selectors[table] = rows;
        return { error: null };
      },
      maybeSingle: async () => ({ data: read(), error: null }),
      select: (columns: string) => {
        const names = columns.split(',').map((name) => name.trim());
        read = () =>
          Object.fromEntries(names.map((name) => [name, db.rule[name]])) as Row;
        return query;
      },
      update: (row: Row) => {
        Object.assign(db.rule, row);
        return query;
      },
    };
    return query;
  };
  return {
    ...(await importOriginal<typeof import('../_lib')>()),
    loadCapacityRules: async () => ({ data: [], error: null }),
    requireCapacityAccess: async () => ({
      boardId: 'board-1',
      sbAdmin: { from },
      wsId: 'ws-1',
    }),
    validateSelectors: async () => null,
  };
});

const { PATCH } = await import('./route');

const boardId = '00000000-0000-4000-8000-000000000001';
const ruleId = '00000000-0000-4000-8000-000000000002';
const listId = '00000000-0000-4000-8000-000000000003';
const nextListId = '00000000-0000-4000-8000-000000000004';
const labelId = '00000000-0000-4000-8000-000000000005';

const rule = {
  counting_mode: 'all_non_deleted',
  disabled_reason: null,
  enabled: true,
  enforcement: 'hard',
  id: ruleId,
  label_match_mode: 'all',
  limit_value: 5,
  metric: 'estimation_points',
  name: 'Review',
  project_match_mode: 'all',
};
const selectors = {
  task_capacity_rule_labels: [{ label_id: labelId, rule_id: ruleId }],
  task_capacity_rule_lists: [{ list_id: listId, rule_id: ruleId }],
};
const written = { updated_at: expect.any(String), updated_by: 'user-1' };

async function patch(body: unknown) {
  const response = await (PATCH as any)(
    new Request('http://localhost/capacity-rules', {
      body: JSON.stringify(body),
      method: 'PATCH',
    }),
    { boardId, ruleId, wsId: 'ws-1' }
  );
  expect(response.status).toBe(200);
}

describe('capacity rule update', () => {
  beforeEach(() => {
    db.rule = { ...rule };
    db.selectors = { ...selectors };
  });

  it('switches a rule off without touching its limits or selectors', async () => {
    await patch({ enabled: false });

    expect(db.rule).toEqual({
      ...rule,
      ...written,
      disabled_reason: 'manually_disabled',
      enabled: false,
    });
    expect(db.selectors).toEqual(selectors);
  });

  it.each([
    { disabled_reason: null, enabled: true },
    { disabled_reason: 'manually_disabled', enabled: false },
    { disabled_reason: 'selector_deleted', enabled: false },
  ])('renames a rule and keeps its state $disabled_reason', async (state) => {
    Object.assign(db.rule, state);

    await patch({ name: 'Renamed' });

    expect(db.rule).toEqual({ ...rule, ...state, ...written, name: 'Renamed' });
    expect(db.selectors).toEqual(selectors);
  });

  it.each([
    { disabled_reason: null, enabled: true },
    { disabled_reason: 'manually_disabled', enabled: false },
  ])('replaces a list and keeps the state $disabled_reason', async (state) => {
    Object.assign(db.rule, state);

    await patch({ listIds: [nextListId] });

    expect(db.rule).toEqual({ ...rule, ...state, ...written });
    expect(db.selectors).toEqual({
      ...selectors,
      task_capacity_rule_lists: [{ list_id: nextListId, rule_id: ruleId }],
    });
  });

  it('switches a rule on while it replaces a list', async () => {
    Object.assign(db.rule, {
      disabled_reason: 'selector_deleted',
      enabled: false,
    });

    await patch({ enabled: true, listIds: [nextListId] });

    expect(db.rule).toEqual({ ...rule, ...written });
  });
});
