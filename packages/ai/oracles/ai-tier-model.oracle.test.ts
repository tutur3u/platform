/**
 * This oracle owns gateway model mapping and FREE vs PAID tier plan model
 * selection in packages/ai/src/credits/model-mapping.ts and resolve-plan-model.ts.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { WorkspaceProductTier } from '@tuturuuu/types';
import * as fc from 'fast-check';
import {
  isGoogleModelId,
  matchesAllowedModel,
  normalizeStableModelId,
  resolveGatewayModelId,
  toBareModelName,
  toGatewayModelId,
} from '../src/credits/model-mapping';
import {
  type PlanModelCapability,
  PlanModelResolutionError,
  selectEffectivePlanModel,
} from '../src/credits/resolve-plan-model';
import {
  modelIsGoogleModelId,
  modelMatchesAllowedModel,
  modelNormalizeStableModelId,
  modelResolveGatewayModelId,
  modelSelectEffectivePlanModel,
  modelToBareModelName,
} from './ai-admission-model';

// ---------------------------------------------------------------------------
// Property 3: Model mapping & FREE vs PAID tier plan model selection
// ---------------------------------------------------------------------------

type TierModelKind =
  | 'free-requested-allowed'
  | 'free-requested-paid-model-denied-falls-back'
  | 'paid-pro-image-fallback'
  | 'free-image-fallback'
  | 'language-global-default'
  | 'retired-alias-normalized'
  | 'default-missing-throws'
  | 'default-disabled-throws'
  | 'default-wrong-capability-throws'
  | 'default-not-in-allowlist-throws'
  | 'empty-allowlist-permits-all'
  | 'unknown-tier-image-fallback'
  | 'requested-missing-model'
  | 'global-default-missing-model'
  | 'global-default-disabled'
  | 'global-default-wrong-cap';

const TIER_MODEL_KINDS: TierModelKind[] = [
  'free-requested-allowed',
  'free-requested-paid-model-denied-falls-back',
  'paid-pro-image-fallback',
  'free-image-fallback',
  'language-global-default',
  'retired-alias-normalized',
  'default-missing-throws',
  'default-disabled-throws',
  'default-wrong-capability-throws',
  'default-not-in-allowlist-throws',
  'empty-allowlist-permits-all',
  'unknown-tier-image-fallback',
  'requested-missing-model',
  'global-default-missing-model',
  'global-default-disabled',
  'global-default-wrong-cap',
];

oracleProperty({
  id: 'ai-tier-model-mapping-and-selection',
  work: { ratio: 1.0 },
  owns: [
    'packages/ai/src/credits/model-mapping.ts#normalizeStableModelId',
    'packages/ai/src/credits/model-mapping.ts#toGatewayModelId',
    'packages/ai/src/credits/model-mapping.ts#resolveGatewayModelId',
    'packages/ai/src/credits/model-mapping.ts#matchesAllowedModel',
    'packages/ai/src/credits/model-mapping.ts#isGoogleModelId',
    'packages/ai/src/credits/model-mapping.ts#toBareModelName',
    'packages/ai/src/credits/resolve-plan-model.ts#getDefaultModelField',
    'packages/ai/src/credits/resolve-plan-model.ts#getFallbackPlanModelId',
    'packages/ai/src/credits/resolve-plan-model.ts#selectEffectivePlanModel',
    'packages/ai/src/credits/resolve-plan-model.ts#PlanModelResolutionError.constructor',
  ],
  law: {
    statement:
      'FREE and paid tier model selection enforces tier allowlists, capability, and enabled status, maps retired aliases consistently, and never lets a FREE tier select a paid-only model or receive a paid tier fallback.',
    authority:
      'packages/ai/src/credits/resolve-plan-model.ts & model-mapping.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<TierModelKind>(...TIER_MODEL_KINDS),
      paidTier: fc.constantFrom<WorkspaceProductTier>(
        'PLUS',
        'PRO',
        'MAX',
        'ULTRA',
        'ENTERPRISE'
      ),
    }),
    runs: 40,
    bases: 1,
    fixedSeeds: [20261206],
    states: TIER_MODEL_KINDS,
    constructed: TIER_MODEL_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({ kind, paidTier: 'PRO' as WorkspaceProductTier }),
    })),
  },
  resolve: (h) => {
    const models = new Map<
      string,
      { id: string; is_enabled: boolean; type: PlanModelCapability }
    >([
      [
        'google/gemini-3.1-flash-lite',
        {
          id: 'google/gemini-3.1-flash-lite',
          is_enabled: true,
          type: 'language',
        },
      ],
      [
        'google/gemini-2.5-pro',
        { id: 'google/gemini-2.5-pro', is_enabled: true, type: 'language' },
      ],
      [
        'anthropic/claude-sonnet',
        { id: 'anthropic/claude-sonnet', is_enabled: true, type: 'language' },
      ],
      [
        'google/imagen-4.0-fast-generate-001',
        {
          id: 'google/imagen-4.0-fast-generate-001',
          is_enabled: true,
          type: 'image',
        },
      ],
      [
        'google/imagen-4.0-generate-001',
        {
          id: 'google/imagen-4.0-generate-001',
          is_enabled: true,
          type: 'image',
        },
      ],
      [
        'google/disabled-model',
        { id: 'google/disabled-model', is_enabled: false, type: 'language' },
      ],
    ]);

    let capability: PlanModelCapability = 'language';
    let tier: WorkspaceProductTier = 'FREE';
    let allowed_models: string[] = ['google/gemini-3.1-flash-lite'];
    let default_language_model: string | null = null;
    let default_image_model: string | null = null;
    let globalDefault: string | null = null;
    let requestedModel: string | null = null;

    switch (h.kind) {
      case 'free-requested-allowed':
        requestedModel = 'gemini-3.1-flash-lite';
        break;
      case 'free-requested-paid-model-denied-falls-back':
        requestedModel = 'google/gemini-2.5-pro';
        break;
      case 'paid-pro-image-fallback':
        capability = 'image';
        tier = h.paidTier;
        allowed_models = ['google/imagen-4.0-generate-001'];
        break;
      case 'free-image-fallback':
        capability = 'image';
        tier = 'FREE';
        allowed_models = ['google/imagen-4.0-fast-generate-001'];
        break;
      case 'language-global-default':
        tier = h.paidTier;
        allowed_models = [
          'google/gemini-2.5-pro',
          'google/gemini-3.1-flash-lite',
        ];
        globalDefault = 'google/gemini-2.5-pro';
        break;
      case 'retired-alias-normalized':
        requestedModel = 'gemini-3-flash';
        default_language_model = 'google/gemini-3.1-flash-lite-preview';
        break;
      case 'default-missing-throws':
        default_language_model = 'google/does-not-exist';
        allowed_models = ['google/does-not-exist'];
        break;
      case 'default-disabled-throws':
        default_language_model = 'google/disabled-model';
        allowed_models = ['google/disabled-model'];
        break;
      case 'default-wrong-capability-throws':
        default_language_model = 'google/imagen-4.0-fast-generate-001';
        allowed_models = ['google/imagen-4.0-fast-generate-001'];
        break;
      case 'default-not-in-allowlist-throws':
        default_language_model = 'google/gemini-2.5-pro';
        allowed_models = ['google/gemini-3.1-flash-lite'];
        break;
      case 'empty-allowlist-permits-all':
        tier = h.paidTier;
        allowed_models = [];
        requestedModel = 'anthropic/claude-sonnet';
        break;
      case 'unknown-tier-image-fallback':
        capability = 'image';
        tier = 'UNKNOWN_TIER' as unknown as WorkspaceProductTier;
        allowed_models = ['google/imagen-4.0-fast-generate-001'];
        break;
      case 'requested-missing-model':
        requestedModel = 'google/does-not-exist';
        break;
      case 'global-default-missing-model':
        globalDefault = 'google/does-not-exist';
        allowed_models = [
          'google/does-not-exist',
          'google/gemini-3.1-flash-lite',
        ];
        break;
      case 'global-default-disabled':
        globalDefault = 'google/disabled-model';
        allowed_models = [
          'google/disabled-model',
          'google/gemini-3.1-flash-lite',
        ];
        break;
      case 'global-default-wrong-cap':
        globalDefault = 'google/imagen-4.0-fast-generate-001';
        allowed_models = [
          'google/imagen-4.0-fast-generate-001',
          'google/gemini-3.1-flash-lite',
        ];
        break;
    }

    return {
      history: h,
      args: {
        allocation: {
          id: `alloc-${tier}`,
          tier,
          allowed_models,
          default_language_model,
          default_image_model,
        },
        capability,
        modelsById: models,
        globalDefault,
        requestedModel,
      },
    };
  },
  model: ({ args }) => ({
    selection: modelSelectEffectivePlanModel(args),
    mappingChecks: {
      normPreview: modelNormalizeStableModelId(
        'google/gemini-3.1-flash-lite-preview'
      ),
      normFlash3: modelNormalizeStableModelId('gemini-3-flash'),
      gwCustom: `openai/${modelNormalizeStableModelId('gpt-5')}`,
      resolvedCustom: modelResolveGatewayModelId('gpt-5', 'openai'),
      isGoogleBare: modelIsGoogleModelId('gemini-2.5-flash'),
      isGooglePrefixed: modelIsGoogleModelId('google/gemini-2.5-flash'),
      isGoogleOther: modelIsGoogleModelId('anthropic/claude-sonnet'),
      bare: modelToBareModelName('google/gemini-2.5-flash'),
      bareNoSlash: modelToBareModelName('gemini-2.5-flash'),
      allowedTrue: modelMatchesAllowedModel('gemini-2.5-flash', [
        'google/gemini-2.5-flash',
      ]),
      allowedFalse: modelMatchesAllowedModel('google/gemini-2.5-pro', [
        'google/gemini-3.1-flash-lite',
      ]),
    },
  }),
  reached: (plan) => [plan.history.kind],
  driver: ({ args }, observe) => {
    try {
      let selection: ReturnType<typeof modelSelectEffectivePlanModel>;
      try {
        const res = selectEffectivePlanModel(args);
        selection = { ok: true, ...res };
      } catch (err) {
        if (err instanceof PlanModelResolutionError) {
          selection = {
            ok: false,
            code: err.code as
              | 'DEFAULT_MODEL_DISABLED'
              | 'DEFAULT_MODEL_INVALID',
          };
        } else {
          throw err;
        }
      }
      observe('selection', selection);
      observe('mappingChecks', {
        normPreview: normalizeStableModelId(
          'google/gemini-3.1-flash-lite-preview'
        ),
        normFlash3: normalizeStableModelId('gemini-3-flash'),
        gwCustom: toGatewayModelId('openai', 'gpt-5'),
        resolvedCustom: resolveGatewayModelId('gpt-5', 'openai'),
        isGoogleBare: isGoogleModelId('gemini-2.5-flash'),
        isGooglePrefixed: isGoogleModelId('google/gemini-2.5-flash'),
        isGoogleOther: isGoogleModelId('anthropic/claude-sonnet'),
        bare: toBareModelName('google/gemini-2.5-flash'),
        bareNoSlash: toBareModelName('gemini-2.5-flash'),
        allowedTrue: matchesAllowedModel('gemini-2.5-flash', [
          'google/gemini-2.5-flash',
        ]),
        allowedFalse: matchesAllowedModel('google/gemini-2.5-pro', [
          'google/gemini-3.1-flash-lite',
        ]),
      });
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
        'selection',
        'tier-plan-model-selection',
        get('selection'),
        expected.selection
      ) ??
      differs(
        'mappingChecks',
        'model-mapping-parity',
        get('mappingChecks'),
        expected.mappingChecks
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'rejects FREE tier receiving paid-only requested model',
      law: 'tier-plan-model-selection',
      history: { constructed: 'free-requested-paid-model-denied-falls-back' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'selection'
            ? {
                ...o,
                value: {
                  ok: true,
                  allocationId: 'alloc-FREE',
                  modelId: 'google/gemini-2.5-pro',
                  source: 'requested',
                  tier: 'FREE',
                },
              }
            : o
        ),
    },
  ],
});
