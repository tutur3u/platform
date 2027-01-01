import { vi } from 'vitest';
import { sharedFakeCalendarOAuthNonceLedger } from '@/lib/calendar/calendar-oauth-nonce-ledger.test-utils';
import {
  type WorkspaceKind,
  workspaceKindQuery,
} from '@/lib/calendar/test-fixtures/workspace-kinds';

interface ExistingCalendarToken {
  id: string;
  refresh_token: string | null;
  created_at?: string;
  is_active?: boolean;
  deactivated_reason?: string | null;
  deactivated_at?: string | null;
}

export function createTokenResponse(
  refreshToken: string | null = 'refresh-token',
  scope = 'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar'
) {
  return new Response(
    JSON.stringify({
      access_token: 'access-token',
      expires_in: 3600,
      ...(refreshToken ? { refresh_token: refreshToken } : {}),
      token_type: 'Bearer',
      scope,
    }),
    { headers: { 'Content-Type': 'text/plain' } }
  );
}

export function createSupabaseClient({
  existingToken = null,
  savedCalendars = [],
  updateMatches = true,
  workspace = 'personal',
}: {
  existingToken?: ExistingCalendarToken | null;
  savedCalendars?: string[];
  updateMatches?: boolean;
  workspace?: WorkspaceKind;
} = {}) {
  const connectionsInsertMock = vi.fn(async () => ({ error: null }));
  const tokenInsertMock = vi.fn(async () => ({ error: null }));
  // The update chain records its filters; `updateMatches: false` simulates
  // a guarded write that lost to a concurrent quarantine.
  const tokenUpdateFilters: Array<[string, unknown]> = [];
  const tokenUpdateChain = {
    eq: vi.fn((column: string, value: unknown) => {
      tokenUpdateFilters.push([column, value]);
      return tokenUpdateChain;
    }),
    is: vi.fn((column: string, value: unknown) => {
      tokenUpdateFilters.push([`is.${column}`, value]);
      return tokenUpdateChain;
    }),
    select: vi.fn(async () => ({
      data: updateMatches ? [{ id: existingToken?.id ?? 'token-id' }] : [],
      error: null,
    })),
  };
  const tokenUpdateEqMock = tokenUpdateChain.eq;
  const tokenUpdateMock = vi.fn(() => tokenUpdateChain);

  const client = {
    from: vi.fn((table: string) => {
      if (table === 'calendar_auth_tokens') {
        let selection = '';
        const query = {
          eq: () => query,
          insert: tokenInsertMock,
          is: () => query,
          select: (nextSelection: string) => {
            selection = nextSelection;
            return query;
          },
          single: vi.fn(async () => {
            if (selection === 'id') {
              return {
                data: { id: existingToken?.id ?? 'token-id' },
                error: null,
              };
            }

            if (existingToken) {
              return { data: existingToken, error: null };
            }

            return {
              data: null,
              error: { code: 'PGRST116', message: 'No rows found' },
            };
          }),
          update: tokenUpdateMock,
        };

        return query;
      }

      if (table === 'workspaces') return workspaceKindQuery(workspace);

      throw new Error(`Unexpected table: ${table}`);
    }),
  };

  // Only the server client may read or change the connections.
  const serverFrom = sharedFakeCalendarOAuthNonceLedger().client.from;
  serverFrom.mockImplementation((table) => {
    if (table !== 'calendar_connections')
      throw new Error(`Unexpected server table: ${table}`);
    const saved = Promise.resolve({
      data: savedCalendars.map((calendar_id) => ({
        auth_token_id: existingToken?.id ?? 'token-id',
        calendar_id,
        is_enabled: false,
      })),
      error: null,
    });
    return {
      insert: connectionsInsertMock,
      select: () => ({ eq: () => ({ eq: () => saved }) }),
    };
  });

  return {
    connectionsInsertMock,
    client,
    serverFrom,
    tokenInsertMock,
    tokenUpdateEqMock,
    tokenUpdateFilters,
    tokenUpdateMock,
  };
}

export const tokenExchangeFailures = [
  {
    reason: 'invalid_grant',
    status: 400,
    providerResponse: () =>
      Response.json(
        { error: 'invalid_grant', error_description: 'private fixture' },
        { status: 400 }
      ),
    message: /lượt cấp quyền này không còn hiệu lực/i,
  },
  {
    reason: 'calendar_scope_missing',
    status: 200,
    providerResponse: () =>
      createTokenResponse(
        'refresh-token',
        'https://www.googleapis.com/auth/calendar.readonly'
      ),
    message: /cho phép truy cập Lịch Google/,
  },
];
