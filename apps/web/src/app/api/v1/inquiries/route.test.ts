// @vitest-environment node
import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const f = vi.hoisted(() => ({
  client: vi.fn(),
  admin: vi.fn(),
  resolve: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: f.client,
  createAdminClient: f.admin,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: f.resolve,
}));
vi.mock('next/server', async () => ({
  ...(await vi.importActual<object>('next/server')),
  connection: vi.fn(),
}));

import { PATCH } from './[id]/route';
import { POST } from './route';

it.each([
  ['POST', POST],
  [
    'PATCH',
    (req: Request) =>
      PATCH(req, { params: Promise.resolve({ id: 'synthetic-inquiry' }) }),
  ],
] as const)(
  'blocks cross-origin %s cookie mutations before authentication/admin work',
  async (method, handler) => {
    vi.clearAllMocks();
    const result = await handler(
      new Request('https://app.test/api/v1/inquiries', {
        method,
        headers: { cookie: 'synthetic=invalid', origin: 'https://cross.test' },
        body: JSON.stringify({ is_read: true }),
      })
    );
    expect(result.status).toBe(403);
    expect(f.client).not.toHaveBeenCalled();
    expect(f.admin).not.toHaveBeenCalled();
  }
);
it('rejects a513-character message before Supabase work', async () => {
  vi.clearAllMocks();
  const result = await POST(
    new Request('https://app.test/api/v1/inquiries', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Synthetic',
        email: 'synthetic@example.test',
        type: 'support',
        product: 'web',
        subject: 'Synthetic',
        message: 'm'.repeat(513),
      }),
    })
  );
  expect(result.status).toBe(400);
  expect(f.client).not.toHaveBeenCalled();
  expect(f.admin).not.toHaveBeenCalled();
});

it('submits a signed-in support form inquiry through the server admin client', async () => {
  vi.clearAllMocks();
  const actorId = '00000000-0000-4000-8000-000000008010';
  const inquiryId = '00000000-0000-4000-8000-000000008011';
  const insert = vi.fn(() => ({
    select: () => ({
      single: async () => ({ data: { id: inquiryId }, error: null }),
    }),
  }));

  f.client.mockResolvedValue({ from: vi.fn() });
  f.resolve.mockResolvedValue({ user: { id: actorId }, authError: null });
  f.admin.mockResolvedValue({ from: () => ({ insert }) });

  const result = await POST(
    new Request('https://app.test/api/v1/inquiries', {
      method: 'POST',
      headers: {
        cookie: 'sb-access-token=session',
        origin: 'https://app.test',
      },
      body: JSON.stringify({
        id: '00000000-0000-4000-8000-000000008099',
        name: 'Jane Doe',
        email: 'jane@example.com',
        type: 'support',
        product: 'web',
        subject: 'Help with workspace',
        message: 'Submitting inquiry through the contact form route.',
      }),
    })
  );

  expect(result.status).toBe(201);
  expect(await result.json()).toEqual({ success: true, inquiryId });
  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'Jane Doe',
      email: 'jane@example.com',
      type: 'support',
      product: 'web',
      subject: 'Help with workspace',
      message: 'Submitting inquiry through the contact form route.',
      creator_id: actorId,
    })
  );
  const insertedPayload = (insert.mock.calls as unknown[][])[0]?.[0];
  expect(insertedPayload).not.toHaveProperty('id');
});

it('rejects unauthenticated support form submission before admin insert', async () => {
  vi.clearAllMocks();
  f.client.mockResolvedValue({});
  f.resolve.mockResolvedValue({ user: null, authError: null });

  const result = await POST(
    new Request('https://app.test/api/v1/inquiries', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Guest',
        email: 'guest@example.com',
        type: 'support',
        product: 'web',
        subject: 'Help request',
        message: 'Unauthenticated inquiry attempt.',
      }),
    })
  );

  expect(result.status).toBe(401);
  expect(f.admin).not.toHaveBeenCalled();
});
