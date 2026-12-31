import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  calendarList: vi.fn(),
  exchange: vi.fn<typeof fetch>(),
  fullSync: vi.fn(),
}));

vi.mock('@tuturuuu/google', () => ({
  OAuth2Client: vi.fn(function OAuth2Client(this: {
    setCredentials: () => void;
  }) {
    this.setCredentials = vi.fn();
  }),
  google: {
    calendar: () => ({ calendarList: { list: mocks.calendarList } }),
    oauth2: () => ({
      userinfo: {
        get: async () => ({ data: { email: 'person@example.com' } }),
      },
    }),
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.auth }));
vi.mock('@tuturuuu/trigger/google-calendar-full-sync', () => ({
  performFullSyncForWorkspace: mocks.fullSync,
}));
vi.mock('@tuturuuu/supabase/next/server', async () => {
  const { sharedFakeCalendarOAuthNonceLedger } =
    await import('@/lib/calendar/calendar-oauth-nonce-ledger.test-utils');
  return {
    createAdminClient: async () => sharedFakeCalendarOAuthNonceLedger().client,
  };
});
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));

import { sharedFakeCalendarOAuthNonceLedger } from '@/lib/calendar/calendar-oauth-nonce-ledger.test-utils';
import { createCalendarOAuthState } from '@/lib/calendar/calendar-oauth-state';
import {
  notKnownPersonal,
  type WorkspaceKind,
} from '@/lib/calendar/test-fixtures/workspace-kinds';
import {
  createSupabaseClient,
  createTokenResponse,
} from './fixtures.test.fixtures';
import { GET } from './route';

/** One finished Google sign-in in a workspace of this kind. */
async function signIn(workspace: WorkspaceKind, again = false) {
  const supabase = createSupabaseClient({
    existingToken: again
      ? { id: 'token-id', refresh_token: 'stored-refresh-token' }
      : null,
    workspace,
  });
  mocks.auth.mockResolvedValue({
    ok: true,
    supabase: supabase.client,
    user: { id: 'user-1' },
  });
  const { state } = createCalendarOAuthState(
    'google',
    { userId: 'user-1', wsId: 'workspace-1' },
    'google-client-secret'
  );
  const response = await GET(
    new Request(
      `https://tuturuuu.com/api/v1/calendar/auth/callback?code=abc&state=${encodeURIComponent(state)}`
    )
  );
  return { response, supabase };
}

function expectConnected(response: Response) {
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toMatch(
    /\/workspace-1\?provider=google&connected=true$/
  );
}

describe('what a Google sign-in brings into a workspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sharedFakeCalendarOAuthNonceLedger().reset();
    vi.stubEnv('GOOGLE_CLIENT_ID', 'google-client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'google-client-secret');
    vi.stubGlobal('fetch', mocks.exchange);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.exchange.mockImplementation(async () => createTokenResponse());
    mocks.fullSync.mockResolvedValue([]);
    mocks.calendarList.mockResolvedValue({
      data: { items: [{ id: 'person@example.com', summary: 'Main' }] },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('copies the main calendar into a personal workspace', async () => {
    const { response, supabase } = await signIn('personal');

    expectConnected(response);
    expect(supabase.tokenInsertMock).toHaveBeenCalledTimes(1);
    expect(mocks.fullSync).toHaveBeenCalledWith(
      'primary',
      'workspace-1',
      'access-token',
      'refresh-token'
    );
  });

  it.each(notKnownPersonal)(
    'saves the account and copies nothing when the workspace is: %s',
    async (kind) => {
      const { response, supabase } = await signIn(kind);

      expectConnected(response);
      expect(supabase.tokenInsertMock).toHaveBeenCalledTimes(1);
      expect(mocks.fullSync).not.toHaveBeenCalled();
    }
  );

  it('offers every calendar of the account to a personal workspace', async () => {
    const { supabase } = await signIn('personal');

    expect(supabase.calendarConnectionsUpsertMock).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          calendar_id: 'person@example.com',
          is_enabled: true,
          ws_id: 'workspace-1',
        }),
      ],
      { onConflict: 'ws_id, calendar_id' }
    );
  });

  it.each(notKnownPersonal)(
    'switches no calendar on when the workspace is: %s',
    async (kind) => {
      const { response, supabase } = await signIn(kind);

      expectConnected(response);
      expect(mocks.calendarList).not.toHaveBeenCalled();
      expect(supabase.calendarConnectionsUpsertMock).not.toHaveBeenCalled();
    }
  );

  it('leaves calendars as they are when an account signs in again in a team', async () => {
    const { response, supabase } = await signIn('team', true);

    expectConnected(response);
    expect(supabase.tokenUpdateMock).toHaveBeenCalledTimes(1);
    expect(supabase.client.from).not.toHaveBeenCalledWith(
      'calendar_connections'
    );
  });

  it('copies nothing into a team when the account signs in again', async () => {
    const { response, supabase } = await signIn('team', true);

    expectConnected(response);
    expect(supabase.tokenUpdateMock).toHaveBeenCalledTimes(1);
    expect(mocks.fullSync).not.toHaveBeenCalled();
  });
});
