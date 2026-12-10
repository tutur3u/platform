import { inspect } from 'node:util';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as rotateKey } from './[keyId]/rotate/route';
import { GET as getKey, PUT as updateKey } from './[keyId]/route';
import { GET as getUsageLogs } from './[keyId]/usage-logs/route';
import { GET as getRoles } from './roles/route';
import { POST as createKey, GET as listKeys } from './route';

const mocks = vi.hoisted(() => ({
  normalizeWorkspaceId: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) =>
    (request: NextRequest, context: { params: unknown }) =>
      handler(
        request,
        { user: { id: 'user-1' }, supabase: { from: mocks.from } },
        context.params
      ),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: mocks.from }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
}));
vi.mock('@tuturuuu/auth/api-keys', () => ({
  generateApiKey: () => ({ key: 'example-key', prefix: 'example-prefix' }),
  hashApiKey: async () => 'example-hash',
}));
vi.mock('./shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./shared')>()),
  assertWorkspaceApiKeysAccess: async () => null,
}));

const params = {
  wsId: '10000000-0000-4000-8000-000000000001',
  keyId: '10000000-0000-4000-8000-000000000002',
};
const message = 'database-message-marker';
const details = 'database-details-marker';
const hint = 'database-hint-marker';
const dbError = { code: '57014', message, details, hint };

function failedQuery(table: string, needsKeyLookup: boolean) {
  const result = { data: null, error: dbError, count: null };
  const promise = Promise.resolve(result);
  const chain = () => promise;
  return Object.assign(promise, {
    select: chain,
    eq: chain,
    order: chain,
    range: chain,
    not: chain,
    insert: chain,
    update: chain,
    maybeSingle: async () =>
      needsKeyLookup && table === 'workspace_api_keys'
        ? { data: { id: params.keyId, ws_id: params.wsId }, error: null }
        : result,
  });
}

function expectSanitizedLog() {
  const calls = vi.mocked(console.error).mock.calls;
  const loggedText = inspect(calls, { depth: null });
  expect(loggedText).not.toContain(message);
  expect(loggedText).not.toContain(details);
  expect(loggedText).not.toContain(hint);
  expect(calls).toEqual([
    [expect.any(String), { code: '57014', kind: 'transient' }],
  ]);
}

const handlers = [
  {
    name: 'GET collection',
    path: '',
    handler: listKeys,
    responseMessage: 'Error fetching workspace API configs',
  },
  {
    name: 'POST collection',
    path: '',
    method: 'POST',
    body: { name: 'Example', role_id: null, expires_at: null },
    handler: createKey,
    responseMessage: 'Error creating workspace API key',
  },
  {
    name: 'GET key',
    path: `/${params.keyId}`,
    handler: getKey,
    responseMessage: 'Error fetching workspace API key',
  },
  {
    name: 'PUT key',
    path: `/${params.keyId}`,
    method: 'PUT',
    body: { name: 'Updated example' },
    handler: updateKey,
    responseMessage: 'Error updating workspace API key',
  },
  {
    name: 'POST rotate',
    path: `/${params.keyId}/rotate`,
    method: 'POST',
    handler: rotateKey,
    responseMessage: 'Error rotating API key',
  },
  {
    name: 'GET roles',
    path: '/roles',
    handler: getRoles,
    responseMessage: 'Error fetching workspace roles',
  },
  {
    name: 'GET usage logs',
    path: `/${params.keyId}/usage-logs`,
    handler: getUsageLogs,
    responseMessage: 'Error fetching usage logs',
    needsKeyLookup: true,
  },
];

function requestFor({ path, method, body }: (typeof handlers)[number]) {
  return new NextRequest(
    `http://localhost/api/v1/workspaces/${params.wsId}/api-keys${path}`,
    { method, body: body && JSON.stringify(body) }
  );
}

describe.each(handlers)('$name', (route) => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.normalizeWorkspaceId.mockResolvedValue(params.wsId);
    mocks.from.mockImplementation((table: string) =>
      failedQuery(table, route.needsKeyLookup ?? false)
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('redacts errors returned by the database and preserves the response', async () => {
    const response = await route.handler(requestFor(route), { params });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ message: route.responseMessage });
    expectSanitizedLog();
  });

  it('redacts thrown errors and preserves the response', async () => {
    mocks.normalizeWorkspaceId.mockRejectedValueOnce(
      Object.assign(new Error(message), { code: dbError.code, details, hint })
    );

    const response = await route.handler(requestFor(route), { params });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ message: 'Internal server error' });
    expectSanitizedLog();
  });
});
