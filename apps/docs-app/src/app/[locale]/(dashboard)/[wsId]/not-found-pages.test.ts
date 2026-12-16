import { InternalApiError } from '@tuturuuu/internal-api/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DocsDocumentPage from './[documentId]/page';
import DocsListPage from './page';

const mock = vi.hoisted(() => ({
  context: vi.fn(),
  list: vi.fn(),
  document: vi.fn(),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: async () => ({ id: 'session-user' }),
}));
vi.mock('@tuturuuu/internal-api/client', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/client')>()),
  withForwardedInternalApiAuth: () => ({ baseUrl: 'https://tuturuuu.com' }),
}));
vi.mock('@tuturuuu/internal-api/documents', () => ({
  getWorkspaceDocumentsContext: mock.context,
  listWorkspaceDocuments: mock.list,
  getWorkspaceDocument: mock.document,
}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('./_components/docs-home', () => ({ DocsHome: () => null }));
vi.mock('./[documentId]/_components/document-editor', () => ({
  DocumentEditor: () => null,
}));

const WS = '00000000-0000-4000-8000-000000000001';

beforeEach(() => {
  vi.resetAllMocks();
  mock.context.mockResolvedValue({ ws_id: WS, hierarchy: false });
  mock.list.mockResolvedValue({ data: [], pagination: {} });
});

describe('Docs pages for paths Web cannot resolve', () => {
  it('renders not-found for /docs/<unknown-slug>', async () => {
    mock.context.mockRejectedValue(
      new InternalApiError('Workspace not found', 404)
    );
    await expect(
      DocsListPage({
        params: Promise.resolve({ wsId: 'unknown-slug' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NOT_FOUND');
    expect(mock.context).toHaveBeenCalledWith(
      'unknown-slug',
      expect.anything()
    );
    expect(mock.list).not.toHaveBeenCalled();
  });

  it('renders not-found for /docs/<wsId>/<non-uuid>', async () => {
    mock.document.mockRejectedValue(
      new InternalApiError('Document not found', 404)
    );
    await expect(
      DocsDocumentPage({
        params: Promise.resolve({ wsId: 'acme', documentId: 'not-a-uuid' }),
      })
    ).rejects.toThrow('NOT_FOUND');
    expect(mock.document).toHaveBeenCalledWith(
      WS,
      'not-a-uuid',
      expect.anything()
    );
  });

  it('renders a resolved workspace list', async () => {
    await expect(
      DocsListPage({
        params: Promise.resolve({ wsId: 'acme' }),
        searchParams: Promise.resolve({}),
      })
    ).resolves.toBeTruthy();
  });

  it('renders a clear not-enabled state for /docs/personal when Docs is disabled', async () => {
    mock.context.mockRejectedValue(
      new InternalApiError('Docs unavailable', 403)
    );
    const element = await DocsListPage({
      params: Promise.resolve({ wsId: 'personal' }),
      searchParams: Promise.resolve({}),
    });
    expect(element).toBeTruthy();
    expect(JSON.stringify(element)).toContain('not_enabled_title');
    expect(mock.list).not.toHaveBeenCalled();
  });

  it('keeps 404 for /docs/personal when auth fails with 401', async () => {
    mock.context.mockRejectedValue(new InternalApiError('Unauthorized', 401));
    await expect(
      DocsListPage({
        params: Promise.resolve({ wsId: 'personal' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NOT_FOUND');
  });
});
