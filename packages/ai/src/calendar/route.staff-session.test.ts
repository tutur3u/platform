import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  captureConsole,
  failingProviderStream,
} from '../test-fixtures/provider-stream-error';

const f = vi.hoisted(() => ({
  user: vi.fn(),
  member: vi.fn(),
  normalize: vi.fn(),
  memory: vi.fn(),
  stream: vi.fn(),
}));
vi.mock('@ai-sdk/google', () => ({ google: () => 'model' }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ auth: { getUser: f.user } }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: f.normalize,
  verifyWorkspaceMembershipType: f.member,
  WorkspaceAuthError: class extends Error {},
  WorkspaceNotFoundError: class extends Error {},
}));
vi.mock('../memory', () => ({ withAiMemory: f.memory }));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText: f.stream,
}));

import { POST } from './route';

const staff = {
  id: 'staff-id',
  email: 'staff@tuturuuu.com',
  email_confirmed_at: '2026-01-01',
  identities: [{ provider: 'email', identity_data: {} }],
};
const workspace = '11111111-1111-4111-8111-111111111111';
afterEach(() => vi.unstubAllEnvs());

beforeEach(() => {
  vi.clearAllMocks();
  f.user.mockResolvedValue({ data: { user: staff }, error: null });
  f.normalize.mockResolvedValue(workspace);
  f.memory.mockResolvedValue('model');
  f.stream.mockReturnValue({
    toTextStreamResponse: () => Response.json({ ok: true }),
  });
});
function request(withWorkspace = true, prompt: unknown = 'Schedule a meeting') {
  return new Request('https://calendar.test/api/events/generate', {
    method: 'POST',
    body: JSON.stringify({
      prompt,
      current_time: '2026-01-01T00:00:00Z',
      ...(withWorkspace ? { wsId: 'personal' } : {}),
    }),
  });
}
it.each([
  ['nonmember', { ok: false, error: 'membership_missing' }, 403],
  ['guest', { ok: false, error: 'membership_type_mismatch' }, 403],
  ['lookup failure', { ok: false, error: 'membership_lookup_failed' }, 500],
] as const)(
  'denies %s before memory or generation',
  async (_name, member, status) => {
    f.member.mockResolvedValue(member);
    const response = await POST(request());
    expect(response.status).toBe(status);
    expect(f.memory).not.toHaveBeenCalled();
    expect(f.stream).not.toHaveBeenCalled();
    expect(f.member).toHaveBeenCalledWith(
      expect.objectContaining({
        wsId: workspace,
        userId: staff.id,
        requiredType: 'MEMBER',
      })
    );
  }
);
it('uses the canonical authorized workspace for memory attribution', async () => {
  f.member.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(f.memory).toHaveBeenCalledWith(
    expect.objectContaining({ wsId: workspace, userId: staff.id })
  );
});
it('logs only a safe error name and request id when prompt extraction fails', async () => {
  f.member.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
  using logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const requestId = expect.stringMatching(/^[0-9a-f-]{36}$/);

  const response = await POST(request(true, { private: 'Synthetic prompt' }));

  expect(response.status).toBe(200);
  expect(logged.mock.calls).toEqual([
    ['Error extracting timezone:', { errorName: 'TypeError', requestId }],
    ['Error extracting priority:', { errorName: 'TypeError', requestId }],
  ]);
  expect(logged.mock.calls[0]?.[1].requestId).toBe(
    logged.mock.calls[1]?.[1].requestId
  );
});
it('keeps the prompt out of the console when the provider errors mid-stream', async () => {
  const prompt = 'calendar-private-prompt-sentinel';
  const { model, streamText } = await failingProviderStream(prompt);
  f.member.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
  f.memory.mockResolvedValueOnce(model);
  f.stream.mockImplementationOnce(streamText);
  using captured = captureConsole();

  const response = await POST(request(true, prompt));
  expect(response.status).toBe(200);
  await expect(response.text()).resolves.toBe('Partial reply');

  captured.expectNoPrompt(prompt);
  expect(console.error).toHaveBeenCalledExactlyOnceWith(
    'Calendar AI stream failed',
    { errorName: 'Error', requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) }
  );
});
it('checks membership for the default workspace too', async () => {
  f.member.mockResolvedValue({ ok: false, error: 'membership_missing' });
  const response = await POST(request(false));
  expect(response.status).toBe(403);
  expect(f.normalize).toHaveBeenCalledWith(
    '00000000-0000-0000-0000-000000000000',
    expect.anything(),
    expect.anything()
  );
  expect(f.stream).not.toHaveBeenCalled();
});
it.each([
  [
    'foreign identity',
    {
      ...staff,
      identities: [{ provider: 'azure', identity_data: { tid: 'foreign' } }],
    },
    'approved',
    403,
  ],
  [
    'missing configuration',
    {
      ...staff,
      identities: [{ provider: 'azure', identity_data: { tid: 'approved' } }],
    },
    undefined,
    403,
  ],
  [
    'approved identity',
    {
      ...staff,
      identities: [{ provider: 'azure', identity_data: { tid: 'approved' } }],
    },
    'approved',
    200,
  ],
  [
    'unconfirmed email',
    { ...staff, email_confirmed_at: undefined },
    'approved',
    403,
  ],
  [
    'lookalike',
    { ...staff, email: 'staff@tuturuuu.com.evil' },
    'approved',
    403,
  ],
  [
    'confirmed xwf',
    { ...staff, email: 'staff@xwf.tuturuuu.com' },
    undefined,
    403,
  ],
] as const)(
  'checks staff session: %s',
  async (_name, user, configured, status) => {
    vi.stubEnv('TUTURUUU_AZURE_TENANT_ID', configured);
    f.user.mockResolvedValue({ data: { user }, error: null });
    f.member.mockResolvedValue({ ok: true });
    const response = await POST(request());
    expect(response.status).toBe(status);
    if (status === 403) {
      expect(f.memory).not.toHaveBeenCalled();
      expect(f.stream).not.toHaveBeenCalled();
    }
  }
);
