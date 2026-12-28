import { afterEach, expect, it, vi } from 'vitest';

const createAdminClient = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/supabase/next/server', () => ({ createAdminClient }));

import { executeMiraTool } from '../mira-tool-dispatcher';
import type { MiraToolContext } from '../mira-tool-types';

afterEach(() => vi.unstubAllGlobals());

it('answers that pictures are unavailable without a provider or credit call', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);

  const result = await executeMiraTool(
    'create_image',
    { prompt: 'Draw a roadmap' },
    { userId: 'user-1', wsId: 'workspace-1' } as MiraToolContext
  );

  expect(result).toEqual({
    code: 'image_generation_unavailable',
    error: 'Pictures are not available at the moment. You were not charged.',
    success: false,
  });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(createAdminClient).not.toHaveBeenCalled();
});
