/**
 * This oracle owns AI Studio API key hashing and authentication in
 * `packages/ai/src/api-key-hash.ts` and `packages/ai/src/studio/auth.ts`. It
 * owns `packages/ai/src/api-key-hash.ts#hashApiKey`,
 * `packages/ai/src/api-key-hash.ts#generateAiApiKey`,
 * `packages/ai/src/api-key-hash.ts#extractAiApiKeyPrefix`,
 * `packages/ai/src/api-key-hash.ts#validateApiKeyHash`,
 * `packages/ai/src/studio/auth.ts#readBearerToken`, and
 * `packages/ai/src/studio/auth.ts#authenticateAiStudioRequest`.
 *
 * Law: An expired or revoked AI Studio key, a key without `created_by`, or a
 * key with a bad prefix or mismatched hash never authenticates (always throws
 * 401 `invalid_api_key`).
 */

import { scryptSync } from 'node:crypto';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import * as fc from 'fast-check';
import { vi } from 'vitest';

const { mockCreateAdminClient } = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mockCreateAdminClient,
}));

import {
  extractAiApiKeyPrefix,
  generateAiApiKey,
  hashApiKey as hashAiKey,
  validateApiKeyHash as validateAiKeyHash,
} from '../src/api-key-hash';
import { authenticateAiStudioRequest } from '../src/studio/auth';
import { AiStudioError } from '../src/studio/errors';
import { modelExtractAiApiKeyPrefix } from './ai-admission-model';

let cachedStudioKey: Awaited<ReturnType<typeof generateAiApiKey>> | null = null;

async function getStudioKey() {
  if (!cachedStudioKey) cachedStudioKey = await generateAiApiKey();
  return cachedStudioKey;
}

type StudioKeyKind =
  | 'valid-active'
  | 'valid-future-expiry'
  | 'expired-past'
  | 'expired-exact-now'
  | 'revoked'
  | 'missing-created-by'
  | 'wrong-secret'
  | 'missing-bearer-header'
  | 'invalid-prefix'
  | 'db-error'
  | 'db-row-null'
  | 'malformed-stored-hash';

const STUDIO_KEY_KINDS: StudioKeyKind[] = [
  'valid-active',
  'valid-future-expiry',
  'expired-past',
  'expired-exact-now',
  'revoked',
  'missing-created-by',
  'wrong-secret',
  'missing-bearer-header',
  'invalid-prefix',
  'db-error',
  'db-row-null',
  'malformed-stored-hash',
];

oracleProperty({
  id: 'ai-studio-api-key-auth',
  owns: [
    'packages/ai/src/api-key-hash.ts#hashApiKey',
    'packages/ai/src/api-key-hash.ts#generateAiApiKey',
    'packages/ai/src/api-key-hash.ts#extractAiApiKeyPrefix',
    'packages/ai/src/api-key-hash.ts#validateApiKeyHash',
    'packages/ai/src/studio/auth.ts#readBearerToken',
    'packages/ai/src/studio/auth.ts#authenticateAiStudioRequest',
  ],
  law: {
    statement:
      'AI Studio API key authentication admits only active, unrevoked, unexpired keys with a valid prefix, matching scrypt hash, and created_by actor; every other key fails closed with 401 invalid_api_key.',
    authority: 'packages/ai/src/studio/auth.ts & api-key-hash.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<StudioKeyKind>(...STUDIO_KEY_KINDS),
    }),
    runs: 28,
    bases: 1,
    fixedSeeds: [20261206],
    states: STUDIO_KEY_KINDS,
    constructed: STUDIO_KEY_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({ kind }),
    })),
  },
  resolve: (h) => ({ history: h }),
  model: ({ history: h }) => ({
    admitted: h.kind === 'valid-active' || h.kind === 'valid-future-expiry',
    prefixMatch: true,
    hashCheckOk: true,
  }),
  reached: (plan) => [plan.history.kind],
  driver: async ({ history: h }, observe) => {
    try {
      const studioKey = await getStudioKey();
      mockCreateAdminClient.mockReset();
      const now = Date.now();
      const baseRow = {
        id: 'key-1',
        ws_id: 'ws-1',
        prefix: studioKey.prefix,
        secret_hash: studioKey.hash,
        created_by: 'user-1',
        revoked_at: null as string | null,
        expires_at: null as string | null,
      };

      let header: string | null = `Bearer ${studioKey.secret}`;
      let dbRow: typeof baseRow | null = { ...baseRow };
      let dbErr: unknown = null;

      switch (h.kind) {
        case 'valid-active':
          break;
        case 'valid-future-expiry':
          dbRow.expires_at = new Date(now + 60_000).toISOString();
          break;
        case 'expired-past':
          dbRow.expires_at = new Date(now - 60_000).toISOString();
          break;
        case 'expired-exact-now':
          dbRow.expires_at = new Date(now).toISOString();
          break;
        case 'revoked':
          dbRow.revoked_at = new Date(now - 1000).toISOString();
          break;
        case 'missing-created-by':
          dbRow.created_by = '';
          break;
        case 'wrong-secret':
          header = `Bearer ${studioKey.prefix}_wrongsecretvalue0000000000000000`;
          break;
        case 'missing-bearer-header':
          header = null;
          break;
        case 'invalid-prefix':
          header = 'Bearer ttr_short_abc';
          break;
        case 'db-error':
          dbErr = { message: 'db down' };
          break;
        case 'db-row-null':
          dbRow = null;
          break;
        case 'malformed-stored-hash':
          dbRow.secret_hash = 'no-colon-hash';
          break;
      }

      mockCreateAdminClient.mockResolvedValue({
        schema: () => ({
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: dbRow, error: dbErr }),
              }),
            }),
          }),
        }),
      });

      const req = new Request('https://example.invalid/v1/chat', {
        headers: header ? { authorization: header } : {},
      });

      let admitted = false;
      try {
        const cred = await authenticateAiStudioRequest(req);
        admitted =
          cred.apiKey?.id === 'key-1' &&
          cred.workspaceId === 'ws-1' &&
          cred.actorId === 'user-1';
      } catch (err) {
        if (
          err instanceof AiStudioError &&
          err.status === 401 &&
          err.code === 'invalid_api_key' &&
          err.type === 'authentication_error'
        ) {
          admitted = false;
        } else {
          throw err;
        }
      }

      const p1 = extractAiApiKeyPrefix(studioKey.secret);
      const p2 = extractAiApiKeyPrefix('xxx_ai_0123456789abcdef_secret');
      const p3 = extractAiApiKeyPrefix('ttr_ai_short_secret');
      const p4 = extractAiApiKeyPrefix('ttr_ai_0123456789abcdefX');
      const adminArgOk =
        h.kind === 'invalid-prefix' || h.kind === 'missing-bearer-header'
          ? mockCreateAdminClient.mock.calls.length === 0
          : mockCreateAdminClient.mock.calls[0]?.[0]?.noCookie === true;
      const prefixMatch =
        adminArgOk &&
        typeof studioKey.prefix === 'string' &&
        studioKey.prefix.length === 23 &&
        !studioKey.secret.endsWith('_undefined') &&
        studioKey.secret.length > 40 &&
        p1 === modelExtractAiApiKeyPrefix(studioKey.secret) &&
        p2 === null &&
        p3 === null &&
        p4 === null;

      let hashCheckOk = true;
      if (h.kind === 'malformed-stored-hash') {
        const bad1 = await validateAiKeyHash(studioKey.secret, 'nocolon');
        const bad2 = await validateAiKeyHash(studioKey.secret, 'salt:');
        const emptySaltDigest = scryptSync(studioKey.secret, '', 64).toString(
          'hex'
        );
        const bad3 = await validateAiKeyHash(
          studioKey.secret,
          `:${emptySaltDigest}`
        );
        const bad4 = await validateAiKeyHash(studioKey.secret, 'salt:00');
        const freshlyHashed = await hashAiKey('test-secret');
        const okFresh = await validateAiKeyHash('test-secret', freshlyHashed);
        hashCheckOk =
          bad1 === false &&
          bad2 === false &&
          bad3 === false &&
          bad4 === false &&
          okFresh === true;
      }

      observe('admitted', admitted);
      observe('prefixMatch', prefixMatch);
      observe('hashCheckOk', hashCheckOk);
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
      differs(
        'admitted',
        'studio-key-admitted',
        get('admitted'),
        expected.admitted
      ) ??
      differs(
        'prefixMatch',
        'studio-prefix-extract',
        get('prefixMatch'),
        expected.prefixMatch
      ) ??
      differs(
        'hashCheckOk',
        'studio-hash-check',
        get('hashCheckOk'),
        expected.hashCheckOk
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'rejects expired AI Studio key passing auth',
      law: 'studio-key-admitted',
      history: { constructed: 'expired-past' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'admitted' ? { ...o, value: true } : o
        ),
    },
    {
      name: 'rejects revoked AI Studio key passing auth',
      law: 'studio-key-admitted',
      history: { constructed: 'revoked' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'admitted' ? { ...o, value: true } : o
        ),
    },
  ],
});
