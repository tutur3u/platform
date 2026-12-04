import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  getFeatureFlag: vi.fn(),
  connection: vi.fn(),
  from: vi.fn(),
  query: {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    ilike: vi.fn(),
    single: vi.fn(),
  },
  hierarchy: vi.fn(),
  editor: vi.fn(),
  getUser: vi.fn(),
  listDocs: vi.fn(),
  home: vi.fn(),
}));

class RedirectSignal extends Error {
  readonly destination: string;
  constructor(destination: string) {
    super(`REDIRECT:${destination}`);
    this.destination = destination;
  }
}

class NotFoundSignal extends Error {
  constructor() {
    super('NOT_FOUND');
  }
}

vi.mock('next/server', () => ({
  connection: mocks.connection,
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFoundSignal();
  },
  redirect: (destination: string) => {
    throw new RedirectSignal(destination);
  },
}));

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));

vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: mocks.getFeatureFlag,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: mocks.from }),
  createClient: async () => ({ auth: { getUser: mocks.getUser } }),
}));

vi.mock('@/lib/documents/list', () => ({
  listWorkspaceDocumentsForViewer: mocks.listDocs,
}));

vi.mock('@/lib/documents/realtime-config', () => ({
  offerDocsRealtime: async () => false,
}));

vi.mock('@/components/workspace-wrapper', () => ({
  default: async ({
    params,
    children,
  }: {
    params: Promise<Record<string, string>>;
    children: (context: {
      workspace: { id: string };
      wsId: string;
      isPersonal: boolean;
      documentId?: string;
    }) => Promise<ReactNode>;
  }) => {
    const resolved = await params;
    const wsId = resolved.wsId === 'personal' ? 'ws-personal' : resolved.wsId;
    return children({
      workspace: { id: wsId ?? 'ws-1' },
      wsId: wsId ?? 'ws-1',
      isPersonal: resolved.wsId === 'personal',
      documentId: resolved.documentId,
    });
  },
}));

vi.mock('./hierarchy/document-hierarchy', () => ({
  DocumentHierarchy: ({
    wsId,
    canManage,
    children,
  }: {
    wsId: string;
    canManage?: boolean;
    children: ReactNode;
  }) => {
    mocks.hierarchy({ wsId, canManage });
    return (
      <div data-testid="document-hierarchy" data-ws={wsId}>
        {children}
      </div>
    );
  },
}));

vi.mock('./list/docs-home', () => ({
  DocsHome: (props: {
    wsId: string;
    routeWsId: string;
    personal: boolean;
    initial: { search: string; documents: { name: string }[] } | null;
  }) => {
    mocks.home(props);
    return (
      <section data-route-ws={props.routeWsId}>
        {props.initial?.documents.map((doc) => doc.name).join(',') ??
          'no-initial'}
      </section>
    );
  },
}));
vi.mock('./[documentId]/document-editor', () => ({
  DocumentEditor: (props: {
    documentId: string;
    wsId: string;
    initialDocument: { id?: string; name?: string } | null;
  }) => {
    mocks.editor(props);
    return (
      <div data-editor={props.documentId}>
        {props.initialDocument?.name ?? 'missing'}
      </div>
    );
  },
}));

import DocumentDetailsPage from './[documentId]/page';
import DocumentsLayout from './layout';
import DocumentsPage from './page';

async function resolveElement(node: ReactNode): Promise<ReactNode> {
  if (
    node &&
    typeof node === 'object' &&
    'type' in node &&
    typeof node.type === 'function'
  ) {
    const fn = node.type as (props: unknown) => ReactNode | Promise<ReactNode>;
    return resolveElement(await fn((node as { props: unknown }).props));
  }
  return node;
}

describe('Documents flag-gated and permission-gated routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.mockResolvedValue(undefined);
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: () => false,
    });
    mocks.getFeatureFlag.mockResolvedValue(false);
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    mocks.listDocs.mockResolvedValue({
      data: [{ id: 'doc-1', name: 'Roadmap', created_at: '2026-11-29' }],
      pagination: { limit: 100, offset: 0, filteredTotal: 1 },
    });

    const listResult = Object.assign(
      Promise.resolve({
        data: [{ id: 'doc-1', name: 'Roadmap', created_at: '2026-11-29' }],
        error: null,
      }),
      mocks.query
    );
    mocks.from.mockReturnValue(listResult);
    mocks.query.select.mockReturnValue(listResult);
    mocks.query.eq.mockReturnValue(listResult);
    mocks.query.order.mockReturnValue(listResult);
    mocks.query.ilike.mockReturnValue(listResult);
    mocks.query.single.mockResolvedValue({
      data: { id: 'doc-1', name: 'Roadmap' },
      error: null,
    });
  });

  it('omits DocumentHierarchy when ENABLE_DOCUMENT_HIERARCHY is off and wraps children when on', async () => {
    mocks.getFeatureFlag.mockResolvedValueOnce(false);
    const disabledNode = await resolveElement(
      DocumentsLayout({
        params: Promise.resolve({ wsId: 'ws-1' }),
        children: <span>doc-body</span>,
      })
    );
    const disabledHtml = renderToStaticMarkup(disabledNode);
    expect(disabledHtml).toBe('<span>doc-body</span>');
    expect(mocks.hierarchy).not.toHaveBeenCalled();

    mocks.getFeatureFlag.mockResolvedValueOnce(true);
    const enabledNode = await resolveElement(
      DocumentsLayout({
        params: Promise.resolve({ wsId: 'ws-1' }),
        children: <span>doc-body</span>,
      })
    );
    const enabledHtml = renderToStaticMarkup(enabledNode);
    expect(enabledHtml).toContain('data-testid="document-hierarchy"');
    expect(enabledHtml).toContain('doc-body');
    expect(mocks.hierarchy).toHaveBeenCalledWith({
      wsId: 'ws-1',
      canManage: true,
    });
  });

  it('skips DocumentHierarchy without querying the flag when manage_documents is absent', async () => {
    mocks.getPermissions.mockResolvedValueOnce({
      withoutPermission: (perm: string) => perm === 'manage_documents',
    });
    const node = await resolveElement(
      DocumentsLayout({
        params: Promise.resolve({ wsId: 'ws-1' }),
        children: <span>plain</span>,
      })
    );
    expect(renderToStaticMarkup(node)).toBe('<span>plain</span>');
    expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
  });

  it('denies or redirects DocumentsPage when permissions are missing and renders when authorized', async () => {
    mocks.getPermissions.mockResolvedValueOnce(null);
    await expect(
      resolveElement(
        await DocumentsPage({
          params: Promise.resolve({ wsId: 'ws-1' }),
          searchParams: Promise.resolve({}),
        })
      )
    ).rejects.toBeInstanceOf(NotFoundSignal);

    mocks.getPermissions.mockResolvedValueOnce({
      withoutPermission: (perm: string) => perm === 'manage_documents',
    });
    await expect(
      resolveElement(
        await DocumentsPage({
          params: Promise.resolve({ wsId: 'ws-1' }),
          searchParams: Promise.resolve({}),
        })
      )
    ).rejects.toMatchObject({ destination: '/ws-1' });

    const rendered = await resolveElement(
      await DocumentsPage({
        params: Promise.resolve({ wsId: 'personal' }),
        searchParams: Promise.resolve({ search: [`  ${'a'.repeat(250)} `] }),
      })
    );
    expect(renderToStaticMarkup(rendered)).toContain('Roadmap');
    expect(mocks.listDocs).toHaveBeenCalledWith(
      expect.anything(),
      {
        wsId: 'ws-personal',
        userId: 'user-1',
        supabase: expect.anything(),
        appSession: false,
      },
      false,
      { search: 'a'.repeat(200), limit: 100, offset: 0 }
    );
    expect(mocks.home).toHaveBeenLastCalledWith(
      expect.objectContaining({
        wsId: 'ws-personal',
        routeWsId: 'personal',
        personal: true,
      })
    );
  });

  it('hands the list a null first page when the server read fails', async () => {
    mocks.listDocs.mockResolvedValueOnce(null);
    const rendered = await resolveElement(
      await DocumentsPage({
        params: Promise.resolve({ wsId: 'ws-1' }),
        searchParams: Promise.resolve({}),
      })
    );
    expect(renderToStaticMarkup(rendered)).toContain('no-initial');
    expect(mocks.home).toHaveBeenLastCalledWith(
      expect.objectContaining({ initial: null, personal: false })
    );
  });

  it('gates DocumentDetailsPage by permissions and passes workspace-scoped document to DocumentEditor', async () => {
    mocks.getPermissions.mockResolvedValueOnce(null);
    await expect(
      resolveElement(
        await DocumentDetailsPage({
          params: Promise.resolve({ wsId: 'ws-1', documentId: 'doc-1' }),
        })
      )
    ).rejects.toBeInstanceOf(NotFoundSignal);

    mocks.getPermissions.mockResolvedValueOnce({
      withoutPermission: () => true,
    });
    await expect(
      resolveElement(
        await DocumentDetailsPage({
          params: Promise.resolve({ wsId: 'ws-1', documentId: 'doc-1' }),
        })
      )
    ).rejects.toMatchObject({ destination: '/ws-1' });

    const rendered = await resolveElement(
      await DocumentDetailsPage({
        params: Promise.resolve({ wsId: 'ws-1', documentId: 'doc-1' }),
      })
    );
    expect(renderToStaticMarkup(rendered)).toContain('Roadmap');
    expect(mocks.query.eq).toHaveBeenCalledWith('id', 'doc-1');
    expect(mocks.query.eq).toHaveBeenCalledWith('ws_id', 'ws-1');
    expect(mocks.editor).toHaveBeenLastCalledWith({
      documentId: 'doc-1',
      wsId: 'ws-1',
      initialDocument: { id: 'doc-1', name: 'Roadmap' },
      realtime: false,
    });
  });
});
