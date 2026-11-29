import { randomUUID } from 'node:crypto';
import { verifyRealtimePayload } from '@tuturuuu/realtime/core/token';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/v1/workspaces/[wsId]/documents/[documentId]/realtime/route';
import { DocumentEditor } from './document-editor';
import Page from './page';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  flag: vi.fn(),
  membership: vi.fn(),
  permissions: vi.fn(),
  rpc: vi.fn(),
  user: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('./document-editor', () => ({ DocumentEditor: () => null }));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.user,
}));
vi.mock('@tuturuuu/supabase/next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/supabase/next/server')>()),
  createClient: async () => ({}),
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
  verifyWorkspaceMembershipType: mocks.membership,
  getPermissions: mocks.permissions,
}));
vi.mock(
  '@tuturuuu/utils/abuse-protection/user-suspension',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@tuturuuu/utils/abuse-protection/user-suspension')
    >()),
    checkUserSuspension: async () => ({ suspended: false }),
    isUserCurrentlySuspended: async () => false,
  })
);
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: mocks.flag,
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {},
  accountPrivateRpc: mocks.rpc,
}));

const wsId = randomUUID();
const documentId = randomUUID();
const epoch = randomUUID();
const ticketKey = randomUUID();
const content = { type: 'doc', content: [{ type: 'paragraph' }] };
const row = { id: documentId, content };
const scope = { wsId, documentId };

const fetchWorker = vi.fn(async () => new Response(null, { status: 204 }));
const withoutPermission = vi.fn();

function join() {
  return POST(new Request('https://web.example', { method: 'POST' }), {
    params: Promise.resolve(scope),
  });
}

async function renderEditorBoundary() {
  const page = (await Page({
    params: Promise.resolve(scope),
  })) as ReactElement<{
    children: (params: typeof scope) => Promise<ReactElement>;
  }>;
  return page.props.children(scope);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('DOCS_REALTIME_DOCUMENT_IDS', documentId);
  vi.stubEnv('DOCS_REALTIME_WORKER_URL', 'https://worker.example');
  vi.stubEnv('DOCS_REALTIME_TICKET_SECRET', ticketKey);
  vi.stubEnv('DOCS_REALTIME_SERVICE_SECRET', randomUUID());
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  vi.stubEnv('DOCS_REALTIME_LEASE_END', expiresAt);
  vi.stubGlobal('fetch', fetchWorker);
  fetchWorker.mockResolvedValue(new Response(null, { status: 204 }));
  mocks.user.mockResolvedValue({ user: { id: randomUUID() } });
  mocks.membership.mockResolvedValue({ ok: true });
  withoutPermission.mockReturnValue(false);
  mocks.permissions.mockResolvedValue({ withoutPermission });
  mocks.flag.mockResolvedValue(true);
  mocks.rpc.mockImplementation(async (name) => {
    if (name === 'docs_realtime_available') return true;
    if (name === 'docs_realtime_claim') {
      return { epoch, expiresAt, seed: 'AA==' };
    }
    throw new Error(`Unexpected Docs RPC ${name}`);
  });
  const result = async () => ({ data: row, error: null });
  const eqWorkspace = vi.fn(() => ({ maybeSingle: result, single: result }));
  const eqDocument = vi.fn(() => ({ eq: eqWorkspace }));
  mocks.admin.mockResolvedValue({
    from: () => ({ select: () => ({ eq: eqDocument }) }),
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ['a workspace non-member', false, false],
  ['a workspace member without document permission', true, true],
] as const)('denies realtime admission for %s', async (_, member, denied) => {
  mocks.membership.mockResolvedValue({ ok: member });
  withoutPermission.mockReturnValue(denied);

  const response = await join();

  expect(response.status).toBe(403);
  if (member) {
    expect(withoutPermission).toHaveBeenCalledExactlyOnceWith(
      'manage_documents'
    );
  } else {
    expect(mocks.permissions).not.toHaveBeenCalled();
  }
  expect(mocks.flag).not.toHaveBeenCalled();
  expect(mocks.admin).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(fetchWorker).not.toHaveBeenCalled();
});

it.each([false, true])(
  'uses the workspace realtime flag (%s) for both the editor and join endpoint',
  async (enabled) => {
    mocks.flag.mockResolvedValue(enabled);

    const editor = await renderEditorBoundary();
    expect(editor.type).toBe(DocumentEditor);
    expect(editor.props).toMatchObject({
      initialDocument: row,
      realtime: enabled,
    });
    const response = await join();
    expect(mocks.flag.mock.calls).toEqual([
      [wsId, 'ENABLE_DOCS_REALTIME'],
      [wsId, 'ENABLE_DOCS_REALTIME'],
    ]);
    if (!enabled) {
      expect(response.status).toBe(404);
      expect(mocks.admin).toHaveBeenCalledOnce();
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(fetchWorker).not.toHaveBeenCalled();
      return;
    }
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = await response.json();
    expect(body.endpoint).toBe(
      `wss://worker.example/socket/${wsId}/${documentId}/${epoch}`
    );
    expect(verifyRealtimePayload(body.token, ticketKey)).toMatchObject({
      workspace: wsId,
      document: documentId,
      epoch,
      actor: body.actor,
      role: 'manage_documents',
    });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'docs_realtime_claim',
      expect.objectContaining({ p_workspace: wsId, p_document: documentId })
    );
    expect(fetchWorker).toHaveBeenCalledExactlyOnceWith(
      new URL(
        `https://worker.example/initialize/${wsId}/${documentId}/${epoch}`
      ),
      expect.objectContaining({ method: 'POST' })
    );
  }
);
