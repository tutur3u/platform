import { partialUpdate } from '@tuturuuu/utils/partial-update';
import { expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

import {
  hiveNpcSchema,
  hiveServerSchema,
  hiveWorkflowPatchSchema,
} from './_shared';

it('edits write only what the request sent', () => {
  expect(partialUpdate(hiveNpcSchema).parse({ name: 'Ada' })).toEqual({
    name: 'Ada',
  });
  expect(partialUpdate(hiveServerSchema).parse({ name: 'North' })).toEqual({
    name: 'North',
  });
  expect(hiveWorkflowPatchSchema.parse({ name: 'Harvest' })).toEqual({
    name: 'Harvest',
  });
});
