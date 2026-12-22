import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ meeting: vi.fn(), stored: vi.fn() }));
interface Query {
  select: () => Query;
  eq: () => Query;
  order: () => Query;
  limit: () => Query;
  maybeSingle: () => unknown;
}
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => {
  const table = (name: string) => {
    const query: Query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: () => {
        if (name === 'workspace_meetings') return f.meeting();
        if (name === 'workspace_mira_consent_defaults') return f.stored();
        throw new Error(`unexpected table ${name}`);
      },
    };
    return query;
  };
  return {
    createAdminClient: async () => ({
      from: table,
      schema: () => ({ from: table }),
    }),
  };
});

import {
  readMiraBoxTickedByDefault,
  readMiraBoxTickedByDefaultForMeeting,
} from './room-mira-evidence';

beforeEach(() => {
  vi.resetAllMocks();
  f.meeting.mockResolvedValue({ data: { ws_id: 'ws' }, error: null });
});

it('starts unticked in a workspace that never set a default', async () => {
  f.stored.mockResolvedValue({ data: null, error: null });
  expect(await readMiraBoxTickedByDefault('ws')).toBe(false);
  expect(await readMiraBoxTickedByDefaultForMeeting('meeting')).toBe(false);
  expect(f.stored).toHaveBeenCalledTimes(2);
});

it.each([true, false])('keeps a stored default of %s', async (box_ticked) => {
  f.stored.mockResolvedValue({ data: { box_ticked }, error: null });
  expect(await readMiraBoxTickedByDefault('ws')).toBe(box_ticked);
  expect(await readMiraBoxTickedByDefaultForMeeting('meeting')).toBe(
    box_ticked
  );
});

it('never ticks the box after a failed lookup', async () => {
  f.stored.mockResolvedValue({ data: null, error: new Error('down') });
  await expect(readMiraBoxTickedByDefault('ws')).rejects.toThrow();
  expect(await readMiraBoxTickedByDefaultForMeeting('meeting')).toBe(false);
});
