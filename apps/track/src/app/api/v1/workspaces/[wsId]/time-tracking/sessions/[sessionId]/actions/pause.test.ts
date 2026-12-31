import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../threshold', () => ({ checkSessionThreshold: vi.fn() }));

import { handlePauseAction } from './pause';

const BREAK_TYPE_ID = '33333333-3333-4333-8333-333333333333';

let breakTypeWorkspace: string;
const inserts: Record<string, unknown>[] = [];
const rpc = vi.fn(async (..._args: unknown[]) => ({ error: null }));

const from = (table: string) => {
  const filters: Record<string, unknown> = {};
  const query = {
    eq: (column: string, value: unknown) => {
      filters[column] = value;
      return query;
    },
    insert: async (row: Record<string, unknown>) => {
      inserts.push(row);
      return { error: null };
    },
    maybeSingle: async () => ({
      data:
        table === 'workspace_break_types' &&
        filters.id === BREAK_TYPE_ID &&
        filters.ws_id === breakTypeWorkspace
          ? { id: BREAK_TYPE_ID }
          : null,
      error: null,
    }),
    select: () => query,
    single: async () => ({ data: { id: 'session-1' }, error: null }),
  };
  return query;
};

const pause = () =>
  handlePauseAction({
    canBypass: true,
    normalizedWsId: 'workspace',
    requestBody: {
      action: 'pause',
      breakTypeId: BREAK_TYPE_ID,
      breakTypeName: 'Lunch',
    } as never,
    sbAdmin: { from, rpc } as never,
    session: { start_time: '2026-12-31T08:00:00.000Z' } as never,
    sessionId: 'session-1',
    userId: 'member-1',
  });

describe('pausing for a break', () => {
  beforeEach(() => {
    breakTypeWorkspace = 'workspace';
    inserts.length = 0;
    rpc.mockClear();
  });

  it('uses a break type of the workspace', async () => {
    expect((await pause()).status).toBe(200);
    expect(rpc).toHaveBeenCalledOnce();
    expect(inserts).toEqual([
      expect.objectContaining({ break_type_id: BREAK_TYPE_ID }),
    ]);
  });

  it('keeps the session running for a break type outside the workspace', async () => {
    breakTypeWorkspace = 'other';

    expect((await pause()).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });
});
