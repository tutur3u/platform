/**
 * This oracle owns workspace API key validation, usage logging, and permission
 * boundaries in `packages/auth/src/api-keys.ts`. It owns
 * `packages/auth/src/api-keys.ts#generateApiKey`,
 * `packages/auth/src/api-keys.ts#hashApiKey`,
 * `packages/auth/src/api-keys.ts#validateApiKeyHash`,
 * `packages/auth/src/api-keys.ts#validateApiKey`,
 * `packages/auth/src/api-keys.ts#logApiKeyUsage`,
 * `packages/auth/src/api-keys.ts#hasPermission`,
 * `packages/auth/src/api-keys.ts#hasAnyPermission`, and
 * `packages/auth/src/api-keys.ts#hasAllPermissions`.
 *
 * Law: A workspace API key with bad prefix, missing hash, mismatched hash, or
 * past `expires_at` never passes `validateApiKey`; valid keys return the exact
 * deduplicated union of role and enabled default permissions; `admin` never
 * implies creator-grant or explicit-grant permissions; and usage logging never
 * throws.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { PermissionId } from '@tuturuuu/types';
import * as fc from 'fast-check';
import { vi } from 'vitest';

const { mockCreateAdminClient } = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mockCreateAdminClient,
}));

import {
  generateApiKey,
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
  hashApiKey as hashWorkspaceKey,
  logApiKeyUsage,
  validateApiKey,
  validateApiKeyHash as validateWorkspaceKeyHash,
} from '../src/api-keys';

const MODEL_CREATOR_GRANT_PERMS = new Set([
  'manage_subscription',
  'manage_courses',
]);
const MODEL_EXPLICIT_GRANT_PERMS = new Set([
  'manage_mastermind',
  'operate_mira_channels',
]);

function modelHasPermission(
  permissions: readonly string[],
  permission: string
): boolean {
  if (permissions.includes(permission)) return true;
  if (!permissions.includes('admin')) return false;
  if (permission === 'admin') return false;
  if (MODEL_CREATOR_GRANT_PERMS.has(permission)) return false;
  if (MODEL_EXPLICIT_GRANT_PERMS.has(permission)) return false;
  return true;
}

let cachedWsKey: { key: string; prefix: string; hash: string } | null = null;

async function getWsKey() {
  if (!cachedWsKey) {
    const generated = generateApiKey();
    const hash = await hashWorkspaceKey(generated.key);
    cachedWsKey = { ...generated, hash };
  }
  return cachedWsKey;
}

type WsKeyKind =
  | 'valid-with-role-and-defaults'
  | 'valid-no-role-defaults-only'
  | 'valid-role-error-and-null-defaults'
  | 'prefix-collision-matches-second'
  | 'expired-past-rejected'
  | 'wrong-prefix-rejected'
  | 'wrong-secret-rejected'
  | 'missing-key-hash-ignored'
  | 'db-error-empty-null-and-throw'
  | 'admin-permission-boundaries'
  | 'usage-logging-and-swallows-errors';

const WS_KEY_KINDS: WsKeyKind[] = [
  'valid-with-role-and-defaults',
  'valid-no-role-defaults-only',
  'valid-role-error-and-null-defaults',
  'prefix-collision-matches-second',
  'expired-past-rejected',
  'wrong-prefix-rejected',
  'wrong-secret-rejected',
  'missing-key-hash-ignored',
  'db-error-empty-null-and-throw',
  'admin-permission-boundaries',
  'usage-logging-and-swallows-errors',
];

oracleProperty({
  id: 'workspace-api-key-validation-and-permissions',
  owns: [
    'packages/auth/src/api-keys.ts#generateApiKey',
    'packages/auth/src/api-keys.ts#hashApiKey',
    'packages/auth/src/api-keys.ts#validateApiKeyHash',
    'packages/auth/src/api-keys.ts#validateApiKey',
    'packages/auth/src/api-keys.ts#logApiKeyUsage',
    'packages/auth/src/api-keys.ts#hasPermission',
    'packages/auth/src/api-keys.ts#hasAnyPermission',
    'packages/auth/src/api-keys.ts#hasAllPermissions',
  ],
  law: {
    statement:
      'validateApiKey rejects bad prefixes, missing/mismatched hashes, and expired keys; resolves prefix collisions by full scrypt check; unions role + enabled default permissions without duplicates; enforces admin never implies creator-grant or explicit-grant permissions; and logs usage without throwing.',
    authority: 'packages/auth/src/api-keys.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<WsKeyKind>(...WS_KEY_KINDS),
    }),
    runs: 30,
    bases: 1,
    fixedSeeds: [20261206],
    states: WS_KEY_KINDS,
    constructed: WS_KEY_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({ kind }),
    })),
  },
  resolve: (h) => ({ history: h }),
  model: ({ history: h }) => {
    switch (h.kind) {
      case 'valid-with-role-and-defaults':
      case 'prefix-collision-matches-second':
        return {
          ctx: {
            wsId: 'ws-1',
            keyId: 'k-valid',
            roleId: 'role-1',
            permissions: ['manage_projects', 'view_tasks'],
          },
          extraOk: true,
        };
      case 'valid-no-role-defaults-only':
        return {
          ctx: {
            wsId: 'ws-1',
            keyId: 'k-valid',
            roleId: null,
            permissions: ['manage_projects', 'view_tasks'],
          },
          extraOk: true,
        };
      case 'valid-role-error-and-null-defaults':
        return {
          ctx: {
            wsId: 'ws-1',
            keyId: 'k-valid',
            roleId: 'role-1',
            permissions: [],
          },
          extraOk: true,
        };
      case 'admin-permission-boundaries':
        return {
          ctx: {
            wsId: 'ws-1',
            keyId: 'k-valid',
            roleId: 'role-1',
            permissions: ['admin', 'manage_projects', 'view_tasks'],
          },
          extraOk: true,
        };
      default:
        return { ctx: null, extraOk: true };
    }
  },
  reached: (plan) => [plan.history.kind],
  driver: async ({ history: h }, observe) => {
    try {
      const wsKey = await getWsKey();
      mockCreateAdminClient.mockReset();

      if (h.kind === 'usage-logging-and-swallows-errors') {
        const inserted: Array<Record<string, unknown>> = [];
        mockCreateAdminClient.mockResolvedValueOnce({
          from: (table: string) => ({
            insert: (row: Record<string, unknown>) => {
              inserted.push({ table, ...row });
              return Promise.resolve({ error: null });
            },
          }),
        });
        await logApiKeyUsage({
          apiKeyId: 'k-1',
          wsId: 'ws-1',
          endpoint: '/v1/tasks',
          method: 'GET',
          statusCode: 200,
          ipAddress: '127.0.0.1',
          userAgent: 'test-agent',
          responseTimeMs: 12,
          requestParams: { page: 1 },
          errorMessage: 'none',
        });
        mockCreateAdminClient.mockResolvedValueOnce({
          from: (table: string) => ({
            insert: (row: Record<string, unknown>) => {
              inserted.push({ table, ...row });
              return Promise.reject(new Error('insert failed'));
            },
          }),
        });
        await logApiKeyUsage({
          apiKeyId: 'k-2',
          wsId: 'ws-1',
          endpoint: '/v1/tasks',
          method: 'POST',
          statusCode: 500,
        });
        mockCreateAdminClient.mockRejectedValueOnce(new Error('no admin'));
        await logApiKeyUsage({
          apiKeyId: 'k-3',
          wsId: 'ws-1',
          endpoint: '/v1/tasks',
          method: 'DELETE',
          statusCode: 503,
        });
        const r1 = inserted[0];
        const r2 = inserted[1];
        const extraOk =
          r1?.table === 'workspace_api_key_usage_logs' &&
          r1.api_key_id === 'k-1' &&
          r1.ws_id === 'ws-1' &&
          r1.endpoint === '/v1/tasks' &&
          r1.method === 'GET' &&
          r1.status_code === 200 &&
          r1.ip_address === '127.0.0.1' &&
          r1.user_agent === 'test-agent' &&
          r1.response_time_ms === 12 &&
          r1.error_message === 'none' &&
          r2?.ip_address === null &&
          r2.user_agent === null &&
          r2.response_time_ms === null &&
          r2.request_params === null &&
          r2.error_message === null;
        observe('ctx', null);
        observe('extraOk', extraOk);
        return;
      }

      const now = Date.now();
      const validRow = {
        id: 'k-valid',
        ws_id: 'ws-1',
        key_hash: wsKey.hash,
        role_id: h.kind === 'valid-no-role-defaults-only' ? null : 'role-1',
        expires_at:
          h.kind === 'expired-past-rejected'
            ? new Date(now - 60_000).toISOString()
            : new Date(now + 60_000).toISOString(),
      };

      const rows =
        h.kind === 'prefix-collision-matches-second'
          ? [
              {
                id: 'k-other',
                ws_id: 'ws-2',
                key_hash: 'bad:00',
                role_id: null,
                expires_at: null,
              },
              validRow,
            ]
          : h.kind === 'missing-key-hash-ignored'
            ? [
                {
                  id: 'k-null',
                  ws_id: 'ws-1',
                  key_hash: null,
                  role_id: null,
                  expires_at: null,
                },
              ]
            : [validRow];

      const rolePerms: PermissionId[] =
        h.kind === 'admin-permission-boundaries'
          ? ['admin']
          : ['manage_projects'];
      const defaultPerms =
        h.kind === 'valid-role-error-and-null-defaults'
          ? null
          : [{ permission: 'manage_projects' }, { permission: 'view_tasks' }];

      const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
      let keyLookupCalls = 0;

      const setDb = (keyResult: { data: unknown; error: unknown }) => {
        mockCreateAdminClient.mockResolvedValue({
          from: (table: string) => {
            if (table === 'workspace_api_keys') {
              keyLookupCalls += 1;
              return {
                select: () => ({
                  eq: (col: string, val: unknown) => ({
                    or: async () =>
                      col === 'key_prefix' && val === wsKey.prefix
                        ? keyResult
                        : { data: [], error: null },
                  }),
                }),
              };
            }
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    eq: async (col: string, val: unknown) =>
                      col === 'enabled' && val === true
                        ? { data: defaultPerms, error: null }
                        : { data: [], error: null },
                  }),
                }),
              }),
            };
          },
          schema: () => ({
            rpc: async (fn: string, args: Record<string, unknown>) => {
              rpcCalls.push({ fn, args });
              return h.kind === 'valid-role-error-and-null-defaults'
                ? { data: ['should_ignore'], error: { message: 'rpc err' } }
                : { data: rolePerms, error: null };
            },
          }),
        });
      };

      if (h.kind === 'db-error-empty-null-and-throw') {
        setDb({ data: rows, error: { message: 'fail' } });
        const onErr = await validateApiKey(wsKey.key);
        setDb({ data: null, error: null });
        const onNull = await validateApiKey(wsKey.key);
        setDb({ data: [], error: null });
        const onEmpty = await validateApiKey(wsKey.key);
        mockCreateAdminClient.mockRejectedValueOnce(new Error('client crash'));
        const onThrow = await validateApiKey(wsKey.key);
        observe('ctx', onErr);
        observe(
          'extraOk',
          onErr === null &&
            onNull === null &&
            onEmpty === null &&
            onThrow === null
        );
        return;
      }

      setDb({ data: rows, error: null });
      const suppliedKey =
        h.kind === 'wrong-prefix-rejected'
          ? 'bad_prefix_123456'
          : h.kind === 'wrong-secret-rejected'
            ? `${wsKey.prefix}${'0'.repeat(56)}`
            : wsKey.key;

      const ctx = await validateApiKey(suppliedKey);
      let extraOk = true;
      if (h.kind === 'wrong-prefix-rejected') {
        extraOk = keyLookupCalls === 0;
      } else if (h.kind === 'valid-no-role-defaults-only') {
        extraOk = rpcCalls.length === 0;
      } else if (ctx && h.kind === 'valid-with-role-and-defaults') {
        extraOk =
          rpcCalls.length === 1 &&
          rpcCalls[0]?.args.p_ws_id === 'ws-1' &&
          rpcCalls[0]?.args.p_role_id === 'role-1';
      }

      if (ctx) {
        const testPerms: PermissionId[] = [
          'admin',
          'manage_projects',
          'view_tasks',
          'manage_subscription',
          'manage_courses',
          'manage_mastermind',
          'operate_mira_channels',
        ];
        for (const p of testPerms) {
          if (
            hasPermission(ctx, p) !== modelHasPermission(ctx.permissions, p)
          ) {
            extraOk = false;
          }
        }
        const anyActual = hasAnyPermission(ctx, [
          'manage_subscription',
          'view_tasks',
        ]);
        const anyExpected =
          modelHasPermission(ctx.permissions, 'manage_subscription') ||
          modelHasPermission(ctx.permissions, 'view_tasks');
        const allPassActual = hasAllPermissions(ctx, [
          'manage_projects',
          'view_tasks',
        ]);
        const allPassExpected =
          modelHasPermission(ctx.permissions, 'manage_projects') &&
          modelHasPermission(ctx.permissions, 'view_tasks');
        const allFailActual = hasAllPermissions(ctx, [
          'view_tasks',
          'manage_mastermind',
        ]);
        const allFailExpected =
          modelHasPermission(ctx.permissions, 'view_tasks') &&
          modelHasPermission(ctx.permissions, 'manage_mastermind');
        extraOk =
          extraOk &&
          anyActual === anyExpected &&
          allPassActual === allPassExpected &&
          allFailActual === allFailExpected;
      }

      if (h.kind === 'missing-key-hash-ignored') {
        const b1 = await validateWorkspaceKeyHash(wsKey.key, 'nocolon');
        const b2 = await validateWorkspaceKeyHash(wsKey.key, 'salt:');
        const b3 = await validateWorkspaceKeyHash(wsKey.key, ':abcd');
        const b4 = await validateWorkspaceKeyHash(wsKey.key, 'salt:00');
        const gen = generateApiKey();
        extraOk =
          extraOk &&
          b1 === false &&
          b2 === false &&
          b3 === false &&
          b4 === false &&
          gen.key.startsWith('ttr_') &&
          gen.prefix.length === 12;
      }

      observe('ctx', ctx);
      observe('extraOk', extraOk);
    } catch (error) {
      observe(
        'error',
        error instanceof Error ? error : new Error(String(error))
      );
    }
  },
  check: (_plan, observations, expected) => {
    const err = observations.find((o) => o.checkpoint === 'error');
    if (err) return differs('error', 'no-throw', err.value, null) ?? pass;
    const get = (cp: string) =>
      observations.find((o) => o.checkpoint === cp)?.value;
    return (
      differs('ctx', 'ws-key-context', get('ctx'), expected.ctx) ??
      differs(
        'extraOk',
        'ws-key-permissions-and-guards',
        get('extraOk'),
        expected.extraOk
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'rejects expired workspace API key passing validation',
      law: 'ws-key-context',
      history: { constructed: 'expired-past-rejected' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'ctx'
            ? {
                ...o,
                value: {
                  wsId: 'ws-1',
                  keyId: 'k-valid',
                  roleId: 'role-1',
                  permissions: [],
                },
              }
            : o
        ),
    },
    {
      name: 'rejects admin implying manage_subscription or manage_mastermind',
      law: 'ws-key-permissions-and-guards',
      history: { constructed: 'admin-permission-boundaries' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'extraOk' ? { ...o, value: false } : o
        ),
    },
  ],
});
