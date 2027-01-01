import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionRecord } from '../schemas';
import { handlePauseAction } from './pause';

const WS_ID = '00000000-0000-4000-8000-000000000001';
const SESSION_ID = '00000000-0000-4000-8000-000000000002';
const BREAK_TYPE_ID = '00000000-0000-4000-8000-000000000003';

const breaks: Record<string, unknown>[] = [];
const rpc = vi.fn(async () => ({ error: null }));
let lookupError: Error | null = null;

const from = (table: string) => {
  const filters: Record<string, unknown> = {};
  const query = {
    eq: (column: string, value: unknown) => {
      filters[column] = value;
      return query;
    },
    insert: async (row: Record<string, unknown>) => {
      breaks.push(row);
      return { error: null };
    },
    maybeSingle: async () => ({
      data:
        table === 'workspace_break_types' &&
        filters.id === BREAK_TYPE_ID &&
        filters.ws_id === WS_ID
          ? { id: BREAK_TYPE_ID }
          : null,
      error: lookupError,
    }),
    select: () => query,
    single: async () => ({ data: { id: SESSION_ID }, error: null }),
  };
  return query;
};

const pause = (requestBody: object, normalizedWsId = WS_ID) =>
  handlePauseAction({
    canBypass: false,
    normalizedWsId,
    requestBody: { action: 'pause', ...requestBody },
    sbAdmin: { from, rpc } as unknown as TypedSupabaseClient,
    session: {
      start_time: '2026-12-31T08:00:00.000Z',
    } as unknown as SessionRecord,
    sessionId: SESSION_ID,
    userId: 'member-1',
  });

describe('pausing for a break', () => {
  beforeEach(() => {
    breaks.length = 0;
    lookupError = null;
    rpc.mockClear();
  });

  it('uses a break type of the workspace', async () => {
    expect((await pause({ breakTypeId: BREAK_TYPE_ID })).status).toBe(200);
    expect(rpc).toHaveBeenCalledOnce();
    expect(breaks).toEqual([
      expect.objectContaining({ break_type_id: BREAK_TYPE_ID }),
    ]);
  });

  it('answers 404 for any other break type and keeps the timer running', async () => {
    const response = await pause({ breakTypeId: BREAK_TYPE_ID }, 'other');

    expect(response.status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
    expect(breaks).toEqual([]);
  });

  it('keeps the timer running when the break type cannot be read', async () => {
    lookupError = new Error('unavailable');

    await expect(pause({ breakTypeId: BREAK_TYPE_ID })).rejects.toThrow(
      'unavailable'
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it('needs no break type', async () => {
    expect((await pause({ breakTypeName: 'Lunch' })).status).toBe(200);
    expect(breaks).toEqual([
      expect.objectContaining({
        break_type_id: null,
        break_type_name: 'Lunch',
      }),
    ]);
  });
});
