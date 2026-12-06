import type { SupabaseClient } from '@tuturuuu/supabase';
import { ACTIVE_WORKSPACE_API_KEY_FILTER } from '@tuturuuu/utils/api-key-expiry';
import { beforeAll, describe, expect, it } from 'vitest';
import { hashApiKey } from './api-key-hash';
import {
  type ApiKeyRow,
  createApiKeyTable,
  DB_NOW,
} from './test-fixtures/workspace-api-key-table';
import { validateWorkspaceAccessKey } from './workspace-access-key';

const SECRET = 'synthetic-access-secret';
let keyHash = '';

beforeAll(async () => {
  keyHash = await hashApiKey(SECRET);
});

function row(id: string, expiresAt: string | null, wsId = 'ws-a'): ApiKeyRow {
  return {
    id,
    ws_id: wsId,
    created_by: 'user-1',
    scopes: ['gemini-2.5-flash'],
    key_hash: keyHash,
    expires_at: expiresAt,
  };
}

async function validate(
  rows: ApiKeyRow[],
  keyId: string,
  { wsId = 'ws-a', secret = SECRET } = {}
) {
  const table = createApiKeyTable(rows);
  const result = await validateWorkspaceAccessKey(
    table as unknown as SupabaseClient,
    { wsId, keyId, secret }
  );
  return { result, table };
}

describe('validateWorkspaceAccessKey', () => {
  it('uses the same active-key filter text as validateApiKey', async () => {
    expect(ACTIVE_WORKSPACE_API_KEY_FILTER).toBe(
      'expires_at.is.null,expires_at.gt.now()'
    );
    const { table } = await validate([row('k', null)], 'k');
    expect(table.orFilters).toEqual([ACTIVE_WORKSPACE_API_KEY_FILTER]);
  });

  it('accepts a key that never expires', async () => {
    const { result } = await validate([row('k', null)], 'k');
    expect(result).toEqual({
      ok: true,
      key: { id: 'k', created_by: 'user-1', scopes: ['gemini-2.5-flash'] },
    });
  });

  it('accepts a key that expires after the database clock', async () => {
    const { result } = await validate(
      [row('k', '2026-12-06T02:00:00.001Z')],
      'k'
    );
    expect(result.ok).toBe(true);
  });

  it('rejects a key that expired before the database clock', async () => {
    const { result } = await validate(
      [row('k', '2026-12-06T01:59:59.999Z')],
      'k'
    );
    expect(result.ok).toBe(false);
  });

  it('rejects a key that expires exactly at the database clock', async () => {
    const { result } = await validate([row('k', DB_NOW)], 'k');
    expect(result.ok).toBe(false);
  });

  it('rejects the right secret presented for another workspace', async () => {
    const { result } = await validate([row('k', null, 'ws-b')], 'k');
    expect(result.ok).toBe(false);
  });

  it('rejects a wrong secret for an active key', async () => {
    const { result } = await validate([row('k', null)], 'k', {
      secret: 'synthetic-wrong-secret',
    });
    expect(result).toEqual({ ok: false, error: null });
  });

  it('rejects an unknown key id', async () => {
    const { result } = await validate([row('k', null)], 'missing');
    expect(result.ok).toBe(false);
  });

  it('rejects a row without a stored hash', async () => {
    const { result } = await validate(
      [{ ...row('k', null), key_hash: null }],
      'k'
    );
    expect(result.ok).toBe(false);
  });
});
