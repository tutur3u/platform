import { InternalApiError } from '@tuturuuu/internal-api/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadDocsDocument,
  loadDocsList,
  loadDocsWorkspace,
} from '../app/[locale]/(dashboard)/[wsId]/_lib/context';

const mock = vi.hoisted(() => ({
  session: vi.fn(),
  forwarded: vi.fn(),
  context: vi.fn(),
  list: vi.fn(),
  document: vi.fn(),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mock.session,
}));
vi.mock('@tuturuuu/internal-api/client', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/client')>()),
  withForwardedInternalApiAuth: mock.forwarded,
}));
vi.mock('@tuturuuu/internal-api/documents', () => ({
  getWorkspaceDocumentsContext: mock.context,
  listWorkspaceDocuments: mock.list,
  getWorkspaceDocument: mock.document,
}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: async () => new Headers(),
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));

const options = { baseUrl: 'https://tuturuuu.com' };

beforeEach(() => {
  vi.resetAllMocks();
  mock.session.mockResolvedValue({ id: 'session-user' });
  mock.forwarded.mockReturnValue(options);
  mock.context.mockResolvedValue({ ws_id: 'resolved-id', hierarchy: true });
  mock.list.mockResolvedValue({ data: [], pagination: {} });
  mock.document.mockResolvedValue({
    data: { id: 'doc-1', name: 'Plan' },
    realtime: false,
  });
});

describe('Docs workspace admission', () => {
  it('refuses an absent Docs session before any Web read', async () => {
    mock.session.mockResolvedValue(null);
    await expect(loadDocsWorkspace('personal')).rejects.toThrow('NOT_FOUND');
    expect(mock.session).toHaveBeenCalledWith('docs-app');
    expect(mock.context).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404])(
    'renders not-found for a non-member or denied caller when Web returns %d',
    async (status) => {
      mock.context.mockRejectedValue(new InternalApiError('Forbidden', status));
      await expect(loadDocsList('acme')).rejects.toThrow('NOT_FOUND');
      await expect(loadDocsDocument('acme', 'doc-1')).rejects.toThrow(
        'NOT_FOUND'
      );
      expect(mock.list).not.toHaveBeenCalled();
      expect(mock.document).not.toHaveBeenCalled();
    }
  );

  it('renders not-found for a document Web cannot find', async () => {
    mock.document.mockRejectedValue(new InternalApiError('Missing', 404));
    await expect(loadDocsDocument('acme', 'gone')).rejects.toThrow('NOT_FOUND');
  });

  it('surfaces other Web failures instead of hiding them', async () => {
    mock.context.mockRejectedValue(new InternalApiError('Down', 503));
    await expect(loadDocsWorkspace('acme')).rejects.toThrow('Down');
  });

  it('reads with the resolved workspace ID and forwarded request auth only', async () => {
    await expect(loadDocsDocument('acme', 'doc-1')).resolves.toEqual({
      wsId: 'resolved-id',
      document: { id: 'doc-1', name: 'Plan' },
      realtime: false,
    });
    expect(mock.forwarded).toHaveBeenCalledWith(
      expect.any(Headers),
      expect.objectContaining({ baseUrl: expect.any(String) })
    );
    expect(mock.context).toHaveBeenCalledWith('acme', options);
    expect(mock.document).toHaveBeenCalledWith('resolved-id', 'doc-1', options);
  });

  it('passes the search to the list read', async () => {
    await loadDocsList('acme', 'road');
    expect(mock.list).toHaveBeenCalledWith(
      'resolved-id',
      { search: 'road', limit: 100 },
      options
    );
  });
});
