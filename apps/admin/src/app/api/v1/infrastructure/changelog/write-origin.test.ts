import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  loadGrants: vi.fn(),
  record: vi.fn(),
  writes: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(async () => undefined),
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: vi.fn(async () => ({ id: 'editor-1' })),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  verifyWorkspaceMembershipType: vi.fn(async () => ({ error: null })),
}));
vi.mock('../../../../../lib/admin-access/store', () => ({
  loadActiveAdminAccessGrants: mocks.loadGrants,
  recordAdminAccessEvent: mocks.record,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => {
    const row = {
      data: { id: 'entry-1', is_published: false },
      error: null,
    };
    const builder = {
      error: null,
      eq: () => builder,
      select: () => builder,
      single: async () => row,
    };
    const write = (name: string) => () => {
      mocks.writes.push(name);
      return builder;
    };
    return {
      from: () => ({
        delete: write('delete'),
        insert: write('insert'),
        select: () => builder,
        update: write('update'),
      }),
      storage: {
        from: () => ({
          getPublicUrl: () => ({
            data: { publicUrl: 'https://storage.example.com/cover.png' },
          }),
          upload: async () => {
            mocks.writes.push('upload');
            return { data: { path: 'cover.png' }, error: null };
          },
        }),
      },
    };
  }),
}));

import { POST as publish } from './[id]/publish/route';
import { DELETE, PUT } from './[id]/route';
import { POST as create } from './route';
import { POST as upload } from './upload/route';

const HOST = 'https://admin.tuturuuu.com';
const BASE = `${HOST}/api/v1/infrastructure/changelog`;
const params = { params: Promise.resolve({ id: 'entry-1' }) };

const json = (
  path: string,
  method: string,
  headers: Record<string, string>,
  body?: unknown
) =>
  new Request(`${BASE}${path}`, {
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers,
    method,
  });

const createEntry = (headers: Record<string, string>) =>
  create(
    json('', 'POST', headers, {
      category: 'feature',
      content: { type: 'doc', content: [] },
      slug: 'new-thing',
      title: 'New thing',
    })
  );

const WRITES: [
  string,
  string,
  (headers: Record<string, string>) => Promise<Response>,
][] = [
  ['create', 'insert', createEntry],
  [
    'edit',
    'update',
    (headers) =>
      PUT(json('/entry-1', 'PUT', headers, { title: 'Edited' }), params),
  ],
  [
    'delete',
    'delete',
    (headers) => DELETE(json('/entry-1', 'DELETE', headers), params),
  ],
  [
    'publish',
    'update',
    (headers) =>
      publish(
        json('/entry-1/publish', 'POST', headers, { is_published: true }),
        params
      ),
  ],
  [
    'upload',
    'upload',
    (headers) => {
      const body = new FormData();
      body.append('file', new File(['x'], 'cover.png', { type: 'image/png' }));
      return upload(
        new Request(`${BASE}/upload`, { body, headers, method: 'POST' })
      );
    },
  ],
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.writes.length = 0;
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (id: string) => id === 'manage_changelog',
  });
  mocks.loadGrants.mockResolvedValue([]);
});

describe.each(WRITES)('changelog %s', (_name, write, call) => {
  it.each([
    ['its own origin', { origin: HOST }],
    ['a same-origin fetch', { 'sec-fetch-site': 'same-origin' }],
  ])('accepts %s', async (_case, headers) => {
    const response = await call(headers as Record<string, string>);
    expect(response.ok).toBe(true);
    expect(mocks.writes).toEqual([write]);
  });

  it.each([
    ['another subdomain', { origin: 'https://forms.tuturuuu.com' }],
    [
      'a same-site fetch',
      { origin: 'https://forms.tuturuuu.com', 'sec-fetch-site': 'same-site' },
    ],
    ['an opaque origin', { origin: 'null' }],
    ['no origin', {}],
    [
      'another subdomain with a bearer',
      {
        authorization: 'Bearer fixture',
        origin: 'https://forms.tuturuuu.com',
      },
    ],
  ])('refuses %s', async (_case, headers) => {
    const response = await call(headers as Record<string, string>);
    expect(response.status).toBe(403);
    expect(mocks.writes).toEqual([]);
  });
});

it('refuses another origin for a changelog grant too', async () => {
  mocks.getPermissions.mockResolvedValue({ containsPermission: () => false });
  mocks.loadGrants.mockResolvedValue([
    {
      canWrite: true,
      email: 'person@example.com',
      expiresAt: null,
      id: 'grant-1',
      revokedAt: null,
      role: 'staff',
      sections: ['changelog'],
    },
  ]);
  const refused = await createEntry({ origin: 'https://forms.tuturuuu.com' });
  expect(refused.status).toBe(403);
  expect(mocks.writes).toEqual([]);
  expect((await createEntry({ origin: HOST })).status).toBe(201);
});
