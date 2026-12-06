/**
 * This oracle owns database-backed plan model resolution in
 * `packages/ai/src/credits/resolve-plan-model.ts#resolvePlanModel`.
 *
 * Law: Resolving a workspace plan model requires a workspace ID, loads the
 * active tier allocation and enabled gateway models fail-closed, honors
 * optional global language preferences without failing on missing columns
 * (`42703`), and never resolves a model outside the tier's active allowlist.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import type { WorkspaceProductTier } from '@tuturuuu/types';
import * as fc from 'fast-check';
import { vi } from 'vitest';

const { mockCreateAdminClient, mockGetWorkspaceTier } = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
  mockGetWorkspaceTier: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mockCreateAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspaceTier: mockGetWorkspaceTier,
}));

import {
  PlanModelResolutionError,
  resolvePlanModel,
} from '../src/credits/resolve-plan-model';

type ResolveKind =
  | 'missing-ws-throws'
  | 'allocation-error-throws'
  | 'no-allocation-throws'
  | 'global-default-resolved-via-fallback-client'
  | 'global-settings-42703-ignored'
  | 'global-settings-other-error-logged'
  | 'requested-model-with-custom-client'
  | 'models-error-throws'
  | 'models-null-throws';

const RESOLVE_KINDS: ResolveKind[] = [
  'missing-ws-throws',
  'allocation-error-throws',
  'no-allocation-throws',
  'global-default-resolved-via-fallback-client',
  'global-settings-42703-ignored',
  'global-settings-other-error-logged',
  'requested-model-with-custom-client',
  'models-error-throws',
  'models-null-throws',
];

function makeResolveDb(opts: {
  allocation?: Record<string, unknown> | null;
  allocationError?: { code?: string; message?: string } | null;
  globalPref?: { preferred_model?: string | null } | null;
  globalError?: { code?: string; message?: string } | null;
  models?: Array<{ id: string; type: string; is_enabled: boolean }> | null;
  modelsError?: { code?: string; message?: string } | null;
  onInIds?: (ids: string[]) => void;
}): TypedSupabaseClient {
  const from = (table: string) => ({
    select: () => ({
      eq: (c1: string, v1: unknown) => {
        if (table === 'ai_studio_global_settings') {
          return {
            maybeSingle: async () =>
              c1 === 'singleton' && v1 === true
                ? {
                    data: opts.globalPref ?? null,
                    error: opts.globalError ?? null,
                  }
                : { data: null, error: { code: 'BAD_FILTER' } },
          };
        }
        return {
          eq: (c2: string, v2: unknown) => ({
            maybeSingle: async () =>
              table === 'ai_credit_plan_allocations' &&
              c2 === 'is_active' &&
              v2 === true
                ? {
                    data: opts.allocation ?? null,
                    error: opts.allocationError ?? null,
                  }
                : { data: null, error: null },
          }),
        };
      },
      in: (_col: string, ids: string[]) => {
        opts.onInIds?.(ids);
        const filtered =
          opts.models === null
            ? null
            : (opts.models ?? []).filter((m) => ids.includes(m.id));
        return Promise.resolve({
          data: filtered,
          error: opts.modelsError ?? null,
        });
      },
    }),
  });
  return {
    from,
    schema: (s: string) => (s === 'private' ? { from } : { from: () => ({}) }),
  } as unknown as TypedSupabaseClient;
}

oracleProperty({
  id: 'ai-resolve-plan-model-db',
  work: { ratio: 1.0 },
  owns: ['packages/ai/src/credits/resolve-plan-model.ts#resolvePlanModel'],
  law: {
    statement:
      'resolvePlanModel requires wsId, queries active tier allocations and enabled gateway models, logs DB failures except schema-drift 42703 on global settings, and throws PlanModelResolutionError fail-closed.',
    authority: 'packages/ai/src/credits/resolve-plan-model.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<ResolveKind>(...RESOLVE_KINDS),
      tier: fc.constantFrom<WorkspaceProductTier>('FREE', 'PRO'),
    }),
    runs: 36,
    bases: 1,
    fixedSeeds: [20261206],
    states: RESOLVE_KINDS,
    constructed: RESOLVE_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({ kind, tier: 'PRO' as WorkspaceProductTier }),
    })),
  },
  resolve: (h) => ({ history: h }),
  model: ({ history: h }) => {
    switch (h.kind) {
      case 'missing-ws-throws':
        return { ok: false, code: 'WORKSPACE_ID_REQUIRED' };
      case 'allocation-error-throws':
        return {
          ok: false,
          code: 'NO_ALLOCATION',
          logged: ['Failed to load AI credit allocation:', { code: '57014' }],
        };
      case 'no-allocation-throws':
        return { ok: false, code: 'NO_ALLOCATION', loggedCount: 0 };
      case 'global-default-resolved-via-fallback-client':
        return {
          ok: true,
          modelId: 'google/gemini-2.5-pro',
          source: 'global_default',
          tier: h.tier,
          adminArg: { noCookie: true },
          tierUseAdmin: true,
          hasGlobalInCandidates: true,
        };
      case 'global-settings-42703-ignored':
        return {
          ok: true,
          modelId: 'google/gemini-3.1-flash-lite',
          source: 'plan_default',
          tier: h.tier,
          loggedCount: 0,
        };
      case 'global-settings-other-error-logged':
        return {
          ok: true,
          modelId: 'google/gemini-3.1-flash-lite',
          source: 'plan_default',
          tier: h.tier,
          logged: [
            'Failed to load global AI model preference:',
            { code: '53300' },
          ],
        };
      case 'requested-model-with-custom-client':
        return {
          ok: true,
          modelId: 'google/gemini-2.5-pro',
          source: 'requested',
          tier: h.tier,
          adminCalls: 0,
          hasRequestedInCandidates: true,
        };
      case 'models-error-throws':
        return {
          ok: false,
          code: 'DEFAULT_MODEL_INVALID',
          logged: [
            'Failed to load AI gateway model details:',
            { code: '42P01' },
          ],
        };
      case 'models-null-throws':
        return { ok: false, code: 'DEFAULT_MODEL_INVALID' };
    }
  },
  reached: (plan) => [plan.history.kind],
  driver: async ({ history: h }, observe) => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mockCreateAdminClient.mockReset();
      mockGetWorkspaceTier.mockReset();
      mockGetWorkspaceTier.mockResolvedValue(h.tier);

      let inIds: string[] = [];
      const allocBase = {
        id: `alloc-${h.tier}`,
        tier: h.tier,
        allowed_models: [
          'google/gemini-2.5-pro',
          'google/gemini-3.1-flash-lite',
          'google/imagen-4.0-fast-generate-001',
          'google/imagen-4.0-generate-001',
        ],
        default_language_model: null,
        default_image_model: null,
      };
      const modelsBase = [
        {
          id: 'google/gemini-3.1-flash-lite',
          type: 'language',
          is_enabled: true,
        },
        { id: 'google/gemini-2.5-pro', type: 'language', is_enabled: true },
        {
          id: 'google/imagen-4.0-fast-generate-001',
          type: 'image',
          is_enabled: true,
        },
        {
          id: 'google/imagen-4.0-generate-001',
          type: 'image',
          is_enabled: true,
        },
      ];

      const run = async (
        args: Parameters<typeof resolvePlanModel>[0]
      ): Promise<Record<string, unknown>> => {
        try {
          const res = await resolvePlanModel(args);
          return {
            ok: true,
            modelId: res.modelId,
            source: res.source,
            tier: res.tier,
          };
        } catch (err) {
          if (err instanceof PlanModelResolutionError) {
            return { ok: false, code: err.code };
          }
          throw err;
        }
      };

      let out: Record<string, unknown>;
      if (h.kind === 'missing-ws-throws') {
        out = await run({ capability: 'language', wsId: null });
      } else if (h.kind === 'allocation-error-throws') {
        const sb = makeResolveDb({
          allocationError: { code: '57014', message: 'timeout' },
        });
        const r = await run({
          capability: 'language',
          wsId: 'ws-1',
          sbAdmin: sb,
        });
        out = { ...r, logged: errSpy.mock.calls[0] };
      } else if (h.kind === 'no-allocation-throws') {
        const sb = makeResolveDb({ allocation: null });
        const r = await run({
          capability: 'language',
          wsId: 'ws-1',
          sbAdmin: sb,
        });
        out = { ...r, loggedCount: errSpy.mock.calls.length };
      } else if (h.kind === 'global-default-resolved-via-fallback-client') {
        const sb = makeResolveDb({
          allocation: allocBase,
          globalPref: { preferred_model: 'google/gemini-2.5-pro' },
          models: modelsBase,
          onInIds: (ids) => {
            inIds = ids;
          },
        });
        mockCreateAdminClient.mockResolvedValue(sb);
        const r = await run({ capability: 'language', wsId: 'ws-1' });
        const tierOpts = mockGetWorkspaceTier.mock.calls[0]?.[1] as
          | { useAdmin?: boolean; adminClient?: unknown }
          | undefined;
        out = {
          ...r,
          adminArg: mockCreateAdminClient.mock.calls[0]?.[0],
          tierUseAdmin:
            tierOpts?.useAdmin === true && tierOpts?.adminClient === sb,
          hasGlobalInCandidates:
            inIds.includes('google/gemini-2.5-pro') &&
            inIds.includes('google/gemini-3.1-flash-lite') &&
            inIds.includes(
              h.tier === 'FREE'
                ? 'google/imagen-4.0-fast-generate-001'
                : 'google/imagen-4.0-generate-001'
            ),
        };
      } else if (h.kind === 'global-settings-42703-ignored') {
        const sb = makeResolveDb({
          allocation: allocBase,
          globalError: { code: '42703', message: 'missing column' },
          models: modelsBase,
        });
        const r = await run({
          capability: 'language',
          wsId: 'ws-1',
          sbAdmin: sb,
        });
        out = { ...r, loggedCount: errSpy.mock.calls.length };
      } else if (h.kind === 'global-settings-other-error-logged') {
        const sb = makeResolveDb({
          allocation: allocBase,
          globalError: { code: '53300', message: 'too many conn' },
          models: modelsBase,
        });
        const r = await run({
          capability: 'language',
          wsId: 'ws-1',
          sbAdmin: sb,
        });
        out = { ...r, logged: errSpy.mock.calls[0] };
      } else if (h.kind === 'requested-model-with-custom-client') {
        const sb = makeResolveDb({
          allocation: {
            ...allocBase,
            default_language_model: 'google/gemini-3.1-flash-lite',
          },
          models: modelsBase,
          onInIds: (ids) => {
            inIds = ids;
          },
        });
        const r = await run({
          capability: 'language',
          wsId: 'ws-1',
          requestedModel: 'gemini-2.5-pro',
          sbAdmin: sb,
        });
        out = {
          ...r,
          adminCalls: mockCreateAdminClient.mock.calls.length,
          hasRequestedInCandidates: inIds.includes('google/gemini-2.5-pro'),
        };
      } else if (h.kind === 'models-error-throws') {
        const sb = makeResolveDb({
          allocation: allocBase,
          modelsError: { code: '42P01', message: 'missing table' },
        });
        const r = await run({
          capability: 'image',
          wsId: 'ws-1',
          sbAdmin: sb,
        });
        out = { ...r, logged: errSpy.mock.calls[0] };
      } else {
        const sb = makeResolveDb({
          allocation: allocBase,
          models: null,
        });
        out = await run({
          capability: 'image',
          wsId: 'ws-1',
          sbAdmin: sb,
        });
      }

      observe('result', out);
    } catch (error) {
      observe(
        'error',
        error instanceof Error ? error : new Error(String(error))
      );
    } finally {
      errSpy.mockRestore();
    }
  },
  check: (_plan, observations, expected) => {
    const err = observations.find((o) => o.checkpoint === 'error');
    if (err) return differs('error', 'no-throw', err.value, null) ?? pass;
    const got = observations.find((o) => o.checkpoint === 'result')?.value;
    return differs('result', 'resolve-plan-model', got, expected) ?? pass;
  },
  calibrations: [
    {
      name: 'rejects resolving a plan model without a workspace ID',
      law: 'resolve-plan-model',
      history: { constructed: 'missing-ws-throws' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'result'
            ? {
                ...o,
                value: {
                  ok: true,
                  modelId: 'google/gemini-3.1-flash-lite',
                  source: 'plan_default',
                  tier: 'PRO',
                },
              }
            : o
        ),
    },
  ],
});
