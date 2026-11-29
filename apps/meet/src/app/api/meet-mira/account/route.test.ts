import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';

const f = vi.hoisted(() => ({
  actor: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  live: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale }: { locale: 'en' | 'vi' }) => {
    const { default: messages } =
      locale === 'vi'
        ? await import('../../../../../messages/vi.json')
        : await import('../../../../../messages/en.json');
    const strings = messages.meet.mira_consent;
    return (key: keyof typeof strings) => strings[key];
  },
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: f.actor,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { getUserById: f.get, updateUserById: f.update } },
  }),
}));

vi.mock(
  '@tuturuuu/meet-core/features/live-assistant/privacy-reset',
  async (original) => ({
    ...(await original<object>()),
    withdrawPrivateLiveSessions: f.live,
  })
);

import { GET, POST } from './route';

const origin = 'https://meet.test';
const account = '0b1e0d1c-2f3a-4b5c-8d6e-7f8091a2b3c4';
const marker = 'meet_mira_account_confirmation';

const post = (expectedActorId = account, requestOrigin = origin) =>
  POST(
    new Request(origin + '/api/meet-mira/account', {
      method: 'POST',
      headers: { origin: requestOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedActorId }),
    })
  );

const confirm = (
  body: Record<string, unknown> = {
    action: 'confirm',
    expectedActorId: account,
    locale: 'en',
  },
  requestOrigin = origin
) =>
  POST(
    new Request(origin + '/api/meet-mira/account', {
      method: 'POST',
      headers: { origin: requestOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  );

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('MEET_UX_V2', 'true');
  f.actor.mockResolvedValue({ id: account });
  f.update.mockResolvedValue({
    data: { user: { id: account, app_metadata: {} } },
    error: null,
  });
});

it('withdraws only the signed-in account marker without a meeting id', async () => {
  const response = await post();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(f.actor).toHaveBeenCalledWith('meet');
  expect(f.update).toHaveBeenCalledExactlyOnceWith(account, {
    app_metadata: { [marker]: null },
  });
});

it.each([
  [{ [marker]: '2026-11-25-v1' }, true],
  [{}, false],
] as const)(
  'reads the authenticated account confirmation',
  async (appMetadata, confirmed) => {
    f.get.mockResolvedValue({
      data: { user: { id: account, app_metadata: appMetadata } },
      error: null,
    });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      accountId: account,
      confirmed,
      confirmable: true,
    });
    expect(f.get).toHaveBeenCalledExactlyOnceWith(account);
    expect(f.update).not.toHaveBeenCalled();
  }
);

it('distinguishes an unavailable confirmation lookup from an unconfirmed account', async () => {
  f.get.mockRejectedValue(new Error('unavailable'));
  expect((await GET()).status).toBe(503);
  f.get.mockClear();
  f.actor.mockResolvedValue(null);
  expect((await GET()).status).toBe(401);
  expect(f.get).not.toHaveBeenCalled();
});

it('rejects a cross-origin request, a changed account, and a missing session', async () => {
  expect((await post(account, 'https://other.test')).status).toBe(403);
  expect(f.actor).not.toHaveBeenCalled();
  expect((await post('0b1e0d1c-2f3a-4b5c-8d6e-7f8091a2b3c5')).status).toBe(403);
  f.actor.mockResolvedValue(null);
  expect((await post()).status).toBe(401);
  expect(f.update).not.toHaveBeenCalled();
});

it('ends the account’s Private Mira sessions and shares after withdrawing', async () => {
  expect((await post()).status).toBe(200);
  expect(f.live).toHaveBeenCalledExactlyOnceWith(account);
  f.live.mockClear();
  f.update.mockResolvedValue({ data: null, error: { message: 'down' } });
  expect((await post()).status).toBe(503);
  expect(f.live).not.toHaveBeenCalled();
});

it('records the account statement shown in the confirmation dialog', async () => {
  f.get.mockResolvedValue({
    data: { user: { id: account, app_metadata: {} } },
    error: null,
  });
  f.update.mockImplementation(async (_id, { app_metadata }) => ({
    data: { user: { id: account, app_metadata } },
    error: null,
  }));
  const response = await confirm();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  const stored = f.update.mock.calls[0]?.[1].app_metadata[marker];
  expect(stored).toMatchObject({
    version: '2026-11-25-v1',
    locale: 'en',
    textHash: createHash('sha256')
      .update(en.meet.mira_consent.account_statement)
      .digest('hex'),
  });
  expect(f.live).not.toHaveBeenCalled();
});

it('refuses a confirmation outside the account flow, for another account or origin', async () => {
  vi.stubEnv('MEET_UX_V2', 'false');
  expect((await confirm()).status).toBe(403);
  vi.stubEnv('MEET_UX_V2', 'true');
  expect(
    (
      await confirm({
        action: 'confirm',
        expectedActorId: '0b1e0d1c-2f3a-4b5c-8d6e-7f8091a2b3c5',
        locale: 'en',
      })
    ).status
  ).toBe(403);
  expect((await confirm(undefined, 'https://other.test')).status).toBe(403);
  expect(
    (await confirm({ action: 'confirm', expectedActorId: account })).status
  ).toBe(400);
  f.actor.mockResolvedValue(null);
  expect((await confirm()).status).toBe(401);
  expect(f.update).not.toHaveBeenCalled();
});

it('reports a confirmation that could not be stored', async () => {
  f.get.mockResolvedValue({
    data: { user: { id: account, app_metadata: {} } },
    error: null,
  });
  f.update.mockResolvedValue({ data: null, error: { message: 'down' } });
  expect((await confirm()).status).toBe(503);
});
