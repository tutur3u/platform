/**
 * This oracle owns token-usage normalization and non-double-counting of
 * reasoning tokens in packages/ai/src/credits/token-usage.ts.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import * as fc from 'fast-check';
import {
  normalizeAiTokenUsage,
  toLegacyTokenPricing,
} from '../src/credits/token-usage';
import {
  modelNormalizeTokenUsage,
  modelToLegacyTokenPricing,
} from './ai-admission-model';

// ---------------------------------------------------------------------------
// Property 1: Token usage normalization & non-double-counting of reasoning
// ---------------------------------------------------------------------------

type UsageKind =
  | 'normal-details'
  | 'legacy-reasoning-field'
  | 'reasoning-exceeds-output'
  | 'negative-and-fractional'
  | 'nan-and-infinity'
  | 'all-undefined';

const USAGE_KINDS: UsageKind[] = [
  'normal-details',
  'legacy-reasoning-field',
  'reasoning-exceeds-output',
  'negative-and-fractional',
  'nan-and-infinity',
  'all-undefined',
];

oracleProperty({
  id: 'ai-token-usage-no-double-count',
  work: { ratio: 1.0 },
  owns: [
    'packages/ai/src/credits/token-usage.ts#tokenCount',
    'packages/ai/src/credits/token-usage.ts#normalizeAiTokenUsage',
    'packages/ai/src/credits/token-usage.ts#toLegacyTokenPricing',
  ],
  law: {
    statement:
      'For every SDK usage payload, reasoningTokens <= outputTokens, legacy outputTokens + reasoningTokens === normalized outputTokens (never double-counted), and non-finite or negative counts clamp to 0.',
    authority: 'packages/ai/src/credits/token-usage.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<UsageKind>(...USAGE_KINDS),
      input: fc.integer({ min: 0, max: 5000 }),
      output: fc.integer({ min: 0, max: 5000 }),
      reasoning: fc.integer({ min: 0, max: 6000 }),
    }),
    runs: 50,
    bases: 1,
    fixedSeeds: [20261206],
    states: USAGE_KINDS,
    constructed: USAGE_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({ kind, input: 100, output: 200, reasoning: 80 }),
    })),
  },
  resolve: (h) => {
    let usage: Parameters<typeof normalizeAiTokenUsage>[0];
    switch (h.kind) {
      case 'normal-details':
        usage = {
          inputTokens: h.input,
          outputTokens: h.output,
          outputTokenDetails: { reasoningTokens: h.reasoning },
          reasoningTokens: 9999,
        };
        break;
      case 'legacy-reasoning-field':
        usage = {
          inputTokens: h.input,
          outputTokens: h.output,
          reasoningTokens: h.reasoning,
        };
        break;
      case 'reasoning-exceeds-output':
        usage = {
          inputTokens: h.input,
          outputTokens: 50,
          outputTokenDetails: { reasoningTokens: 400 },
        };
        break;
      case 'negative-and-fractional':
        usage = {
          inputTokens: -12.8,
          outputTokens: 10.9,
          reasoningTokens: 4.7,
        };
        break;
      case 'nan-and-infinity':
        usage = {
          inputTokens: Number.NaN,
          outputTokens: Number.POSITIVE_INFINITY,
          reasoningTokens: Number.NEGATIVE_INFINITY,
        };
        break;
      case 'all-undefined':
        usage = {};
        break;
    }
    return { history: h, usage };
  },
  model: ({ usage }) => {
    const norm = modelNormalizeTokenUsage(usage);
    const legacy = modelToLegacyTokenPricing(usage);
    return { norm, legacy, conservation: true };
  },
  reached: (plan) => [plan.history.kind],
  driver: ({ usage }, observe) => {
    try {
      const norm = normalizeAiTokenUsage(usage);
      const legacy = toLegacyTokenPricing(usage);
      observe('norm', norm);
      observe('legacy', legacy);
      observe(
        'conservation',
        legacy.outputTokens + legacy.reasoningTokens === norm.outputTokens &&
          legacy.outputTokens >= 0 &&
          norm.reasoningTokens <= norm.outputTokens
      );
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
      differs('norm', 'token-usage-normalize', get('norm'), expected.norm) ??
      differs(
        'legacy',
        'legacy-disjoint-buckets',
        get('legacy'),
        expected.legacy
      ) ??
      differs(
        'conservation',
        'no-reasoning-double-charge',
        get('conservation'),
        expected.conservation
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'rejects double-counting reasoning tokens on top of output',
      law: 'no-reasoning-double-charge',
      history: { constructed: 'normal-details' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'conservation' ? { ...o, value: false } : o
        ),
    },
  ],
});
