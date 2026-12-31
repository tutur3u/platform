import { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  touched: [] as string[],
  storage: {
    upload: vi.fn(async () => ({ data: { path: 'demo/x.html' } })),
    download: vi.fn(
      async () =>
        new Blob(['<script>alert(document.cookie)</script>'], {
          type: 'text/html',
        })
    ),
    delete: vi.fn(async () => ({ data: { deleted: 1 } })),
    share: vi.fn(async () => ({
      data: { signedUrl: 'https://storage.test/x' },
    })),
    createSignedUrls: vi.fn(async () => ({ data: [] })),
    list: vi.fn(async () => ({ data: [] })),
    getAnalytics: vi.fn(async () => ({ data: {} })),
  },
}));
const auth = vi.hoisted(() => ({
  user: null as { id: string } | null,
  staff: false,
  member: false,
  fail: false,
}));

vi.mock('tuturuuu', () => ({
  // Any property read means the SDK (and its TUTURUUU_API_KEY) was reached.
  tuturuuu: new Proxy(
    {},
    {
      get(_target, prop) {
        sdk.touched.push(String(prop));
        return prop === 'storage' ? sdk.storage : undefined;
      },
    }
  ),
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: vi.fn(async (app: string) => {
    if (app !== 'external') throw new Error(`unexpected target ${app}`);
    if (auth.fail) throw new Error('session read failed');
    return auth.user;
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({})),
}));
vi.mock('@tuturuuu/supabase/next/user', () => ({
  getVerifiedAuthUser: vi.fn(async () => ({ id: auth.user?.id })),
}));
vi.mock('@tuturuuu/utils/email/staff-session', () => ({
  isVerifiedTuturuuuStaffSession: vi.fn(() => auth.staff),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: vi.fn(async () => ({ ok: auth.member })),
}));

const origin = 'https://external.tuturuuu.com';
const json = (method: string, path: string, body: unknown) =>
  new NextRequest(`${origin}${path}`, {
    method,
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });

async function call(route: string): Promise<Response> {
  switch (route) {
    case 'upload': {
      const form = new FormData();
      form.set(
        'file',
        new File(['<h1>x</h1>'], 'x.html', { type: 'text/html' })
      );
      form.set('path', 'demo');
      const { POST } = await import('./upload/route');
      return POST(
        new NextRequest(`${origin}/api/storage/upload`, {
          method: 'POST',
          body: form,
        })
      );
    }
    case 'download': {
      const { GET } = await import('./download/[...path]/route');
      return GET(
        new NextRequest(`${origin}/api/storage/download/demo/x.html`),
        {
          params: Promise.resolve({ path: ['demo', 'x.html'] }),
        }
      );
    }
    case 'delete': {
      const { DELETE } = await import('./delete/route');
      return DELETE(
        json('DELETE', '/api/storage/delete', { paths: ['demo/x'] })
      );
    }
    case 'share': {
      const { POST } = await import('./share/route');
      return POST(json('POST', '/api/storage/share', { path: 'demo/x' }));
    }
    case 'share-batch': {
      const { POST } = await import('./share-batch/route');
      return POST(
        json('POST', '/api/storage/share-batch', { paths: ['demo/x'] })
      );
    }
    case 'list': {
      const { GET } = await import('./list/route');
      return GET(new NextRequest(`${origin}/api/storage/list?path=demo`));
    }
    default: {
      const { GET } = await import('./analytics/route');
      return (GET as (...args: unknown[]) => Promise<Response>)(
        new NextRequest(`${origin}/api/storage/analytics`)
      );
    }
  }
}

const routes = [
  'upload',
  'download',
  'delete',
  'share',
  'share-batch',
  'list',
  'analytics',
];

beforeEach(() => {
  sdk.touched.length = 0;
  Object.assign(auth, { user: null, staff: false, member: false, fail: false });
});

describe('External storage routes', () => {
  it.each(routes)(
    'refuses an anonymous %s before the SDK is read',
    async (route) => {
      const response = await call(route);
      expect(response.status).toBe(401);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(sdk.touched).toEqual([]);
    }
  );

  it.each(routes)('refuses a signed-in non-staff %s', async (route) => {
    Object.assign(auth, { user: { id: 'user-1' }, member: true });
    expect((await call(route)).status).toBe(403);
    expect(sdk.touched).toEqual([]);
  });

  it.each(routes)(
    'refuses staff outside the root workspace on %s',
    async (route) => {
      Object.assign(auth, { user: { id: 'staff-1' }, staff: true });
      expect((await call(route)).status).toBe(403);
      expect(sdk.touched).toEqual([]);
    }
  );

  it('fails closed when the session read throws', async () => {
    Object.assign(auth, { user: { id: 'staff-1' }, fail: true });
    expect((await call('upload')).status).toBe(403);
    expect(sdk.touched).toEqual([]);
  });

  it.each(routes)('serves %s to root-workspace staff', async (route) => {
    Object.assign(auth, { user: { id: 'staff-1' }, staff: true, member: true });
    expect((await call(route)).status).toBe(200);
    expect(sdk.touched).toContain('storage');
  });

  it('serves an uploaded HTML file only as a sandboxed attachment', async () => {
    Object.assign(auth, { user: { id: 'staff-1' }, staff: true, member: true });
    const response = await call('download');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="x.html"; filename*=UTF-8''x.html`
    );
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; sandbox"
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
});
