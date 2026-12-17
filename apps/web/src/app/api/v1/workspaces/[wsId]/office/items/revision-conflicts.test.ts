// @vitest-environment node
import {
  type OfficeContent,
  workspaceOffice,
} from '@tuturuuu/internal-api/office';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acknowledgedRevision,
  OfficeRevisionConflictError,
} from '@tuturuuu/ui/office/lib/office-content';
import { createOfficeRevisionSaver } from '@tuturuuu/ui/office/lib/revision-save';
import { mockIsolatedClient } from '@/lib/app-session-actor.test-fixtures';
import {
  createOfficeRevisionStore,
  folderId,
  sheetId,
  slidesId,
  writerA,
  writerB,
  wsId,
} from './_revision-store-fixture';

const mocks = vi.hoisted(() => ({
  adminSchema: vi.fn(),
  getFlag: vi.fn(),
  user: vi.fn(),
  viewer: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (code: string) => code,
}));
vi.mock('@tuturuuu/supabase/next/server', async (original) => ({
  ...(await original<typeof import('@tuturuuu/supabase/next/server')>()),
  createClient: async (request?: Request) => ({
    anonymous: mockIsolatedClient(request),
  }),
  createAdminClient: async () => ({ schema: mocks.adminSchema }),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', async (original) => ({
  ...(await original<
    typeof import('@tuturuuu/supabase/next/auth-session-user')
  >()),
  resolveAuthenticatedSessionUser: mocks.user,
}));
vi.mock(
  '@tuturuuu/utils/abuse-protection/user-suspension',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/utils/abuse-protection/user-suspension')
    >()),
    isUserCurrentlySuspended: async () => false,
  })
);
vi.mock('@/lib/wiki/access', () => ({ loadWikiWorkspaceViewer: mocks.viewer }));
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: mocks.getFlag,
}));
vi.mock('@tuturuuu/utils/workspace-helper', async (original) => ({
  ...(await original<typeof import('@tuturuuu/utils/workspace-helper')>()),
  normalizeWorkspaceId: async (workspace: string) => workspace,
  WorkspaceAuthError: class extends Error {},
  WorkspaceNotFoundError: class extends Error {},
}));

import { PUT as saveContent } from './[id]/content/route';
import { POST as restoreRevision } from './[id]/restore/route';
import { GET as getItem } from './[id]/route';

const store = createOfficeRevisionStore();

function makeRequest(
  method: string,
  path: string,
  body?: unknown,
  actorHeader?: string
) {
  return new Request(
    `https://example.test/api/v1/workspaces/${wsId}/office/items${path}`,
    {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(actorHeader && { 'X-Test-Actor': actorHeader }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }
  );
}

const ctx = (id: string) => ({ params: Promise.resolve({ wsId, id }) });

beforeEach(() => {
  vi.resetAllMocks();
  store.reset();
  mocks.getFlag.mockResolvedValue(false);
  mocks.user.mockImplementation(
    async ({ anonymous }: { anonymous: boolean }) => ({
      user: anonymous ? null : { id: writerA },
      authError: null,
    })
  );
  mocks.viewer.mockImplementation(
    async ({
      userId,
      request,
    }: {
      userId: string | null;
      request?: Request;
    }) => ({
      userId: request?.headers.get('X-Test-Actor') ?? userId,
      workspaceMember: true,
      canManageDocuments: true,
    })
  );
  mocks.adminSchema.mockReturnValue(store.schema());
});

describe('Office API revision conflicts and concurrent-writer races', () => {
  it.each([
    ['sheet', sheetId, { cells: { A1: 'v2' } }, { cells: { A1: 'stale' } }],
    ['slides', slidesId, { markdown: '# V2' }, { markdown: '# Stale' }],
  ] as const)(
    'returns 200 for fresh base_revision and 409 without writing for stale base_revision (%s)',
    async (_label, itemId, freshContent, staleContent) => {
      const fresh = await saveContent(
        makeRequest('PUT', `/${itemId}/content`, {
          content: freshContent,
          content_schema_version: 1,
          base_revision: 1,
          checkpoint: true,
        }),
        ctx(itemId)
      );
      expect(fresh.status).toBe(200);
      expect(fresh.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await fresh.json()).toEqual({ revision: 2 });
      expect(store.items.get(itemId)?.content).toEqual(freshContent);
      expect(store.revisions.get(itemId)).toHaveLength(2);

      for (const badRevision of [1, 9]) {
        const conflict = await saveContent(
          makeRequest('PUT', `/${itemId}/content`, {
            content: staleContent,
            content_schema_version: 1,
            base_revision: badRevision,
            checkpoint: true,
          }),
          ctx(itemId)
        );
        expect(conflict.status).toBe(409);
        expect(conflict.headers.get('Cache-Control')).toBe('private, no-store');
        expect(await conflict.json()).toEqual({ current_revision: 2 });
        expect(store.items.get(itemId)?.content).toEqual(freshContent);
        expect(store.items.get(itemId)?.revision).toBe(2);
        expect(store.revisions.get(itemId)).toHaveLength(2);
      }
    }
  );

  it('rejects stale restore with 409 and no write, and restores cleanly with fresh base_revision', async () => {
    const saved = await saveContent(
      makeRequest('PUT', `/${slidesId}/content`, {
        content: { markdown: '# Second' },
        content_schema_version: 1,
        base_revision: 1,
        checkpoint: true,
      }),
      ctx(slidesId)
    );
    expect(saved.status).toBe(200);

    const staleRestore = await restoreRevision(
      makeRequest('POST', `/${slidesId}/restore`, {
        revision: 1,
        base_revision: 1,
      }),
      ctx(slidesId)
    );
    expect(staleRestore.status).toBe(409);
    expect(await staleRestore.json()).toEqual({ current_revision: 2 });
    expect(store.items.get(slidesId)?.content).toEqual({
      markdown: '# Second',
    });
    expect(store.revisions.get(slidesId)).toHaveLength(2);

    const freshRestore = await restoreRevision(
      makeRequest('POST', `/${slidesId}/restore`, {
        revision: 1,
        base_revision: 2,
      }),
      ctx(slidesId)
    );
    expect(freshRestore.status).toBe(200);
    expect(await freshRestore.json()).toEqual({ revision: 3 });
    expect(store.items.get(slidesId)?.content).toEqual({
      markdown: '# Initial',
    });
    expect(store.items.get(slidesId)?.revision).toBe(3);
    expect(store.revisions.get(slidesId)).toHaveLength(3);
  });

  it('serializes concurrent writers so one wins 200, the loser gets 409, and retry after reload succeeds', async () => {
    const payloadA = { cells: { A1: 'from-writer-a' } };
    const payloadB = { cells: { A1: 'from-writer-b' } };

    const [resA, resB] = await Promise.all([
      saveContent(
        makeRequest(
          'PUT',
          `/${sheetId}/content`,
          {
            content: payloadA,
            content_schema_version: 1,
            base_revision: 1,
            checkpoint: true,
          },
          writerA
        ),
        ctx(sheetId)
      ),
      saveContent(
        makeRequest(
          'PUT',
          `/${sheetId}/content`,
          {
            content: payloadB,
            content_schema_version: 1,
            base_revision: 1,
            checkpoint: true,
          },
          writerB
        ),
        ctx(sheetId)
      ),
    ]);

    expect([resA.status, resB.status].sort()).toEqual([200, 409]);
    const winnerIsA = resA.status === 200;
    expect(await (winnerIsA ? resA : resB).json()).toEqual({ revision: 2 });
    expect(await (winnerIsA ? resB : resA).json()).toEqual({
      current_revision: 2,
    });
    expect(store.items.get(sheetId)?.content).toEqual(
      winnerIsA ? payloadA : payloadB
    );
    expect(store.revisions.get(sheetId)).toHaveLength(2);

    const reloaded = await getItem(
      makeRequest('GET', `/${sheetId}`, undefined, writerB),
      ctx(sheetId)
    );
    expect(reloaded.status).toBe(200);
    const { item: current } = await reloaded.json();
    expect(current.revision).toBe(2);

    const retry = await saveContent(
      makeRequest(
        'PUT',
        `/${sheetId}/content`,
        {
          content: { cells: { A1: 'merged' } },
          content_schema_version: 1,
          base_revision: current.revision,
          checkpoint: true,
        },
        writerB
      ),
      ctx(sheetId)
    );
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ revision: 3 });
    expect(store.items.get(sheetId)?.content).toEqual({
      cells: { A1: 'merged' },
    });
  });

  it('resolves a concurrent PUT /content vs POST /restore race with one 200 and one 409', async () => {
    await saveContent(
      makeRequest('PUT', `/${slidesId}/content`, {
        content: { markdown: '# Rev 2' },
        content_schema_version: 1,
        base_revision: 1,
        checkpoint: true,
      }),
      ctx(slidesId)
    );

    const [editRes, restoreRes] = await Promise.all([
      saveContent(
        makeRequest(
          'PUT',
          `/${slidesId}/content`,
          {
            content: { markdown: '# Rev 3 edit' },
            content_schema_version: 1,
            base_revision: 2,
            checkpoint: true,
          },
          writerA
        ),
        ctx(slidesId)
      ),
      restoreRevision(
        makeRequest(
          'POST',
          `/${slidesId}/restore`,
          { revision: 1, base_revision: 2 },
          writerB
        ),
        ctx(slidesId)
      ),
    ]);

    expect([editRes.status, restoreRes.status].sort()).toEqual([200, 409]);
    expect(store.items.get(slidesId)?.revision).toBe(3);
    expect(store.items.get(slidesId)?.content).toEqual(
      editRes.status === 200
        ? { markdown: '# Rev 3 edit' }
        : { markdown: '# Initial' }
    );
  });

  it('rejects invalid base_revision, folder saves, and missing restore targets cleanly', async () => {
    const badBase = await saveContent(
      makeRequest('PUT', `/${sheetId}/content`, {
        content: { cells: {} },
        content_schema_version: 1,
        base_revision: 0,
      }),
      ctx(sheetId)
    );
    expect(badBase.status).toBe(400);
    expect(store.rpcSpy).not.toHaveBeenCalled();

    const folderSave = await saveContent(
      makeRequest('PUT', `/${folderId}/content`, {
        content: { cells: {} },
        content_schema_version: 1,
        base_revision: 1,
      }),
      ctx(folderId)
    );
    expect(folderSave.status).toBe(422);

    const missingTarget = await restoreRevision(
      makeRequest('POST', `/${sheetId}/restore`, {
        revision: 99,
        base_revision: 1,
      }),
      ctx(sheetId)
    );
    expect(missingTarget.status).toBe(404);
  });

  it('propagates 409 through workspaceOffice and createOfficeRevisionSaver without overwriting', async () => {
    const routeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      return saveContent(
        new Request(`https://example.test${url}`, init),
        ctx(sheetId)
      );
    };
    const office = workspaceOffice(wsId, { baseUrl: '', fetch: routeFetch });
    const saver = createOfficeRevisionSaver<OfficeContent>({
      revision: 1,
      schemaVersion: 1,
      transport: {
        write: async (input) =>
          acknowledgedRevision(await office.saveContent(sheetId, input)),
      },
    });

    const external = await saveContent(
      makeRequest(
        'PUT',
        `/${sheetId}/content`,
        {
          content: { cells: { A1: 'writer-b' } },
          content_schema_version: 1,
          base_revision: 1,
          checkpoint: true,
        },
        writerB
      ),
      ctx(sheetId)
    );
    expect(external.status).toBe(200);

    await expect(saver({ cells: { A1: 'writer-a-draft' } })).rejects.toEqual(
      new OfficeRevisionConflictError(2)
    );
    expect(store.items.get(sheetId)?.content).toEqual({
      cells: { A1: 'writer-b' },
    });
    expect(store.items.get(sheetId)?.revision).toBe(2);
  });
});
