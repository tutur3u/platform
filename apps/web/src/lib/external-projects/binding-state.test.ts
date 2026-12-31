import { describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

import { resolveWorkspaceExternalProjectBinding } from './binding-state';
import {
  EXTERNAL_PROJECT_CANONICAL_ID_SECRET,
  EXTERNAL_PROJECT_ENABLED_SECRET,
} from './constants';

type Result = { data: unknown; error: unknown };

function readBinding(binding: Result) {
  const results: Record<string, Result> = {
    canonical_external_projects: {
      data: { adapter: 'yoola', id: 'project-1', is_active: true },
      error: null,
    },
    workspace_external_project_bindings: binding,
    workspace_secrets: {
      data: [
        { name: EXTERNAL_PROJECT_ENABLED_SECRET, value: 'true' },
        { name: EXTERNAL_PROJECT_CANONICAL_ID_SECRET, value: 'project-1' },
      ],
      error: null,
    },
  };
  const from = (table: string) => {
    const query = {
      eq: () => query,
      in: async () => results[table],
      maybeSingle: async () => results[table],
      select: () => query,
    };
    return query;
  };
  return resolveWorkspaceExternalProjectBinding('ws-1', { from } as never);
}

describe('resolveWorkspaceExternalProjectBinding', () => {
  it('fails when the binding cannot be read', async () => {
    await expect(
      readBinding({ data: null, error: { message: 'timeout' } })
    ).rejects.toThrow('timeout');
  });

  it('keeps a disabled binding disabled', async () => {
    await expect(
      readBinding({
        data: {
          canonical_project_id: 'project-1',
          is_enabled: false,
          settings: null,
        },
        error: null,
      })
    ).resolves.toMatchObject({ enabled: false });
  });

  it('uses the legacy settings only without a binding row', async () => {
    await expect(
      readBinding({ data: null, error: null })
    ).resolves.toMatchObject({ canonical_id: 'project-1', enabled: true });
  });
});
