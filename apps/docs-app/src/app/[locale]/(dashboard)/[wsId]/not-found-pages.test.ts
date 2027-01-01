import { InternalApiError } from '@tuturuuu/internal-api/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DocsDocumentPage from './[documentId]/page';
import DocsWorkspaceLayout from './layout';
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
vi.mock('@tuturuuu/start-bridge/next/server', () => ({
  connection: async () => {},
}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: async () => new Headers(),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('./_hierarchy/document-hierarchy', () => ({
  DocumentHierarchy: () => null,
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

  it('renders a clear not-enabled state through layout + page for /docs/personal when Docs is disabled', async () => {
    mock.context.mockRejectedValue(
      new InternalApiError('Docs unavailable', 403)
    );
    const page = await DocsListPage({
      params: Promise.resolve({ wsId: 'personal' }),
      searchParams: Promise.resolve({}),
    });
    const wrapped = await DocsWorkspaceLayout({
      params: Promise.resolve({ wsId: 'personal' }),
      children: page,
    });
    expect(wrapped).toBeTruthy();
    expect(JSON.stringify(wrapped)).toContain('not_enabled_title');
    expect(mock.list).not.toHaveBeenCalled();
  });

  it('still returns 404 for /docs/personal/<documentId> when Docs is disabled', async () => {
    mock.context.mockRejectedValue(
      new InternalApiError('Docs unavailable', 403)
    );
    await expect(
      DocsDocumentPage({
        params: Promise.resolve({ wsId: 'personal', documentId: 'doc-1' }),
      })
    ).rejects.toThrow('NOT_FOUND');
  });

  it('keeps 404 in layout and page for /docs/personal when auth fails with 401', async () => {
    mock.context.mockRejectedValue(new InternalApiError('Unauthorized', 401));
    await expect(
      DocsWorkspaceLayout({
        params: Promise.resolve({ wsId: 'personal' }),
        children: null,
      })
    ).rejects.toThrow('NOT_FOUND');
    await expect(
      DocsListPage({
        params: Promise.resolve({ wsId: 'personal' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NOT_FOUND');
  });
});
