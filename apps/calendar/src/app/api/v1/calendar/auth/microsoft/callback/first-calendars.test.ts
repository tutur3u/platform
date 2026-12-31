import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  calendars: vi.fn(),
}));

vi.mock('@tuturuuu/microsoft', () => ({
  ConfidentialClientApplication: vi.fn(function ConfidentialClientApplication(
    this: Record<string, unknown>
  ) {
    this.acquireTokenByCode = async () => ({
      accessToken: 'access-token',
      account: { homeAccountId: 'home-account', username: 'person' },
      expiresOn: new Date(Date.now() + 3600_000),
    });
    this.getTokenCache = () => ({ serialize: () => '{}' });
  }),
  createGraphClient: () => ({
    api: () => ({
      get: async () => ({ displayName: 'Person', mail: 'person@example.com' }),
    }),
  }),
  createMsalConfig: () => ({}),
  MICROSOFT_CALENDAR_SCOPES: ['Calendars.ReadWrite'],
}));
vi.mock('@tuturuuu/microsoft/calendar', () => ({
  fetchMicrosoftCalendars: mocks.calendars,
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'pkce-verifier' }) }),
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
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.auth }));
vi.mock('@/lib/calendar/microsoft-refresh-credential', () => ({
  microsoftRefreshCredential: () => 'refresh-credential',
}));

import { sharedFakeCalendarOAuthNonceLedger } from '@/lib/calendar/calendar-oauth-nonce-ledger.test-utils';
import { createCalendarOAuthState } from '@/lib/calendar/calendar-oauth-state';
import {
  notKnownPersonal,
  type WorkspaceKind,
  workspaceKindQuery,
} from '@/lib/calendar/test-fixtures/workspace-kinds';
import { GET } from './route';

const SECRET = 'microsoft-client-secret';

/** One finished Outlook sign-in in a workspace of this kind. */
async function signIn(workspace: WorkspaceKind, again = false) {
  const insert = vi.fn(async () => ({ error: null }));
  const insertCalendars = vi.fn(async () => ({ error: null }));
  const update = vi.fn(() => ({
    eq: () => ({
      select: async () => ({ data: [{ id: 'token-id' }], error: null }),
    }),
  }));
  const serverFrom = sharedFakeCalendarOAuthNonceLedger().client.from;
  serverFrom.mockImplementation(() => {
    const saved = Promise.resolve({ data: [], error: null });
    return {
      insert: insertCalendars,
      select: () => ({ eq: () => ({ eq: () => saved }) }),
    };
  });
  const from = vi.fn((table: string) => {
    if (table === 'workspaces') return workspaceKindQuery(workspace);
    if (table === 'calendar_connections')
      throw new Error('Only the server client reads connections');
    let selection = '';
    const tokens = {
      eq: () => tokens,
      insert,
      select: (columns: string) => {
        selection = columns;
        return tokens;
      },
      // Only the last lookup asks for nothing but the id of the saved account.
      single: async () =>
        again || selection === 'id'
          ? { data: { id: 'token-id' }, error: null }
          : { data: null, error: { code: 'PGRST116', message: 'No rows' } },
      update,
    };
    return tokens;
  });
  mocks.auth.mockResolvedValue({
    ok: true,
    supabase: { from },
    user: { id: 'user-1' },
  });
  const { state } = createCalendarOAuthState(
    'microsoft',
    { userId: 'user-1', wsId: 'workspace-1' },
    SECRET
  );
  const response = await GET(
    new Request(
      `https://tuturuuu.com/api/v1/calendar/auth/microsoft/callback?code=abc&state=${encodeURIComponent(state)}`
    )
  );
  return { insert, insertCalendars, response, serverFrom, update };
}

function expectConnected(response: Response) {
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toMatch(
    /\/workspace-1\?provider=microsoft&connected=true$/
  );
}

describe('what an Outlook sign-in brings into a workspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sharedFakeCalendarOAuthNonceLedger().reset();
    vi.stubEnv('MICROSOFT_CLIENT_ID', 'microsoft-client-id');
    vi.stubEnv('MICROSOFT_CLIENT_SECRET', SECRET);
    vi.stubEnv(
      'MICROSOFT_REDIRECT_URI',
      'https://tuturuuu.com/api/v1/calendar/auth/microsoft/callback'
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.calendars.mockResolvedValue([
      { id: 'outlook-1', name: 'Calendar', canEdit: true },
      { id: 'outlook-2', name: 'Holidays', canEdit: false },
    ]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('offers every calendar of the account to a personal workspace', async () => {
    const { insert, response, insertCalendars } = await signIn('personal');

    expectConnected(response);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insertCalendars).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({
        access_role: 'writer',
        auth_token_id: 'token-id',
        calendar_id: 'outlook-1',
        is_enabled: true,
        provider: 'microsoft',
        ws_id: 'workspace-1',
      }),
      expect.objectContaining({
        access_role: 'reader',
        calendar_id: 'outlook-2',
      }),
    ]);
  });

  it.each(notKnownPersonal)(
    'saves the account and switches no calendar on when the workspace is: %s',
    async (kind) => {
      const { insert, response, insertCalendars } = await signIn(kind);

      expectConnected(response);
      expect(insert).toHaveBeenCalledTimes(1);
      expect(mocks.calendars).not.toHaveBeenCalled();
      expect(insertCalendars).not.toHaveBeenCalled();
    }
  );

  it('leaves calendars as they are when an account signs in again in a team', async () => {
    const { insert, response, serverFrom, update } = await signIn('team', true);

    expectConnected(response);
    expect(update).toHaveBeenCalledTimes(1);
    expect(insert).not.toHaveBeenCalled();
    expect(serverFrom).not.toHaveBeenCalled();
  });
});
