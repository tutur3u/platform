import { describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

import { capacityRulePatchSchema } from '../task-boards/[boardId]/capacity-rules/_lib';
import { planItemUpdateSchema, planUpdateSchema } from '../task-plans/_utils';
import {
  entryUpdateSchema,
  goalUpdateSchema,
  leaderboardUpdateSchema,
  metricUpdateSchema,
} from './_schemas';

const itemId = '00000000-0000-4000-8000-000000000001';

describe('task edits write only what the request sent', () => {
  it.each([
    ['metric', metricUpdateSchema, { name: 'Pages' }],
    ['entry', entryUpdateSchema, { note: 'Chapter two' }],
    ['goal', goalUpdateSchema, { name: 'Read more' }],
    ['leaderboard', leaderboardUpdateSchema, { name: 'Spring' }],
    ['plan', planUpdateSchema, { title: 'Week 1' }],
    ['plan item', planItemUpdateSchema, { item_id: itemId, notes: 'Later' }],
    ['capacity rule', capacityRulePatchSchema, { enabled: false }],
  ])('%s', (_name, schema, body) => {
    expect(schema.parse(body)).toEqual(body);
  });

  it('still removes repeated tags', () => {
    expect(goalUpdateSchema.parse({ tags: ['a', 'a', 'b'] })).toEqual({
      tags: ['a', 'b'],
    });
  });
});
