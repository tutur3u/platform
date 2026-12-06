/**
 * This oracle owns output-token credit capping, tier pricing, and plan budget
 * policy in `packages/ai`. It owns
 * `packages/ai/src/credits/cap-output-tokens.ts#resolveHighestTierCost`,
 * `packages/ai/src/credits/cap-output-tokens.ts#readPlanBudgetPolicy`,
 * `packages/ai/src/credits/cap-output-tokens.ts#readModelTokenPrices`,
 * `packages/ai/src/credits/cap-output-tokens.ts#estimateTokenCredits`,
 * `packages/ai/src/credits/cap-output-tokens.ts#capMaxOutputTokensByCredits`,
 * and `packages/ai/src/credits/cap-output-tokens.ts#computeAffordableTokens`.
 *
 * Law: Zero, negative, non-finite, missing-price, or sub-1x-markup budgets
 * never authorize output tokens (`null` / `0` / `Infinity`).
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { SupabaseClient } from '@tuturuuu/supabase/next/client';
import * as fc from 'fast-check';
import {
  capMaxOutputTokensByCredits,
  computeAffordableTokens,
  estimateTokenCredits,
  readModelTokenPrices,
  readOutputPricePerToken,
  readPlanBudgetPolicy,
} from '../src/credits/cap-output-tokens';
import {
  modelCapOutputTokens,
  modelComputeAffordableTokens,
  modelEstimateTokenCredits,
  modelResolveHighestTierCost,
} from './ai-admission-model';

const FLAT_IN = 0.000001;
const FLAT_OUT = 0.000005;
const DEFAULT_POLICY = {
  markupMultiplier: 1.0,
  dailyLimit: null,
  maxRequestsPerDay: null,
};
const FLAT_PRICES = {
  inputPricePerToken: FLAT_IN,
  outputPricePerToken: FLAT_OUT,
  searchPrice: 0,
};

// ---------------------------------------------------------------------------
// Property 2: Output capping, tier pricing & budget policy (cap-output-tokens.ts)
// ---------------------------------------------------------------------------

type CapKind =
  | 'valid-flat-price'
  | 'valid-tiered-price'
  | 'invalid-tier-entry'
  | 'zero-credits'
  | 'negative-credits'
  | 'sub-one-markup'
  | 'bad-max-output-tokens'
  | 'zero-output-price'
  | 'negative-input-price'
  | 'db-error-null-policy'
  | 'no-from-fallback-policy'
  | 'unaffordable-tiny-credits';

const CAP_KINDS: CapKind[] = [
  'valid-flat-price',
  'valid-tiered-price',
  'invalid-tier-entry',
  'zero-credits',
  'negative-credits',
  'sub-one-markup',
  'bad-max-output-tokens',
  'zero-output-price',
  'negative-input-price',
  'db-error-null-policy',
  'no-from-fallback-policy',
  'unaffordable-tiny-credits',
];

function makeCapDbStub(opts: {
  policyRow?: Record<string, unknown> | null;
  policyError?: unknown;
  priceRow?: Record<string, unknown> | null;
  priceError?: unknown;
  omitFrom?: boolean;
}): SupabaseClient {
  if (opts.omitFrom) return null as unknown as SupabaseClient;
  const from = (table: string) => ({
    select: () => ({
      eq: (_c1: string, _v1: unknown) => ({
        eq: (c2: string, v2: unknown) => ({
          maybeSingle: async () =>
            table === 'ai_credit_plan_allocations' &&
            c2 === 'is_active' &&
            v2 === true
              ? {
                  data: opts.policyRow ?? null,
                  error: opts.policyError ?? null,
                }
              : { data: null, error: null },
        }),
      }),
      or: (expr: string) => ({
        eq: (col: string, val: unknown) => ({
          limit: () => ({
            maybeSingle: async () =>
              col === 'is_enabled' &&
              val === true &&
              !expr.includes('undefined')
                ? {
                    data: opts.priceRow ?? null,
                    error: opts.priceError ?? null,
                  }
                : { data: null, error: null },
          }),
        }),
      }),
    }),
  });
  return { from, schema: () => ({ from }) } as unknown as SupabaseClient;
}

oracleProperty({
  id: 'ai-credits-output-cap-and-pricing',
  work: { ratio: 1.0 },
  owns: [
    'packages/ai/src/credits/cap-output-tokens.ts#resolveHighestTierCost',
    'packages/ai/src/credits/cap-output-tokens.ts#readPlanBudgetPolicy',
    'packages/ai/src/credits/cap-output-tokens.ts#readModelTokenPrices',
    'packages/ai/src/credits/cap-output-tokens.ts#readOutputPricePerToken',
    'packages/ai/src/credits/cap-output-tokens.ts#estimateTokenCredits',
    'packages/ai/src/credits/cap-output-tokens.ts#capMaxOutputTokensByCredits',
    'packages/ai/src/credits/cap-output-tokens.ts#computeAffordableTokens',
  ],
  law: {
    statement:
      'Zero, negative, non-finite, missing-price, or <1x markup budgets never authorize tokens (cap returns null, affordable returns 0, estimate returns Infinity); valid flat and tiered prices use highest tier cost as conservative upper bound.',
    authority: 'packages/ai/src/credits/cap-output-tokens.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<CapKind>(...CAP_KINDS),
      credits: fc.integer({ min: 1, max: 1000 }),
      markup: fc.constantFrom(1, 1.25, 2),
    }),
    runs: 48,
    bases: 1,
    fixedSeeds: [20261206],
    states: CAP_KINDS,
    constructed: CAP_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({ kind, credits: 50, markup: 1.25 }),
    })),
  },
  resolve: (h) => ({ history: h }),
  model: ({ history: h }) => {
    const flatEst = modelEstimateTokenCredits({
      inputPricePerToken: FLAT_IN,
      outputPricePerToken: FLAT_OUT,
    });
    switch (h.kind) {
      case 'valid-flat-price':
        return {
          policy: {
            markupMultiplier: h.markup,
            dailyLimit: 500,
            maxRequestsPerDay: 20,
          },
          prices: {
            inputPricePerToken: FLAT_IN,
            outputPricePerToken: FLAT_OUT,
            searchPrice: 0.035,
          },
          est: modelEstimateTokenCredits({
            inputTokens: 100,
            outputTokens: 50,
            reasoningTokens: 25,
            inputPricePerToken: FLAT_IN,
            outputPricePerToken: FLAT_OUT,
            markupMultiplier: h.markup,
          }),
          affordable: modelComputeAffordableTokens(
            h.credits,
            FLAT_OUT,
            h.markup
          ),
          cap: modelCapOutputTokens(4096, h.credits, FLAT_OUT, h.markup),
        };
      case 'valid-tiered-price': {
        const hiOut = modelResolveHighestTierCost(
          [{ cost: '0.000002' }, { cost: 0.00001 }],
          FLAT_OUT
        )!;
        const hiIn = modelResolveHighestTierCost(
          [{ cost: 0.000001 }, { cost: '0.000003' }],
          FLAT_IN
        )!;
        return {
          policy: DEFAULT_POLICY,
          prices: {
            inputPricePerToken: hiIn,
            outputPricePerToken: hiOut,
            searchPrice: 0,
          },
          est: modelEstimateTokenCredits({
            inputTokens: 10,
            outputTokens: 20,
            inputPricePerToken: hiIn,
            outputPricePerToken: hiOut,
            markupMultiplier: 1.0,
          }),
          affordable: modelComputeAffordableTokens(h.credits, hiOut, 1.0),
          cap: modelCapOutputTokens(null, h.credits, hiOut, 1.0),
        };
      }
      case 'invalid-tier-entry':
        return {
          policy: null,
          prices: {
            inputPricePerToken: null,
            outputPricePerToken: null,
            searchPrice: 0,
          },
          est: Number.POSITIVE_INFINITY,
          affordable: 0,
          cap: null,
        };
      case 'zero-credits':
      case 'negative-credits':
        return {
          policy: {
            markupMultiplier: 1.0,
            dailyLimit: 100,
            maxRequestsPerDay: 10,
          },
          prices: FLAT_PRICES,
          est: flatEst,
          affordable: 0,
          cap: null,
        };
      case 'sub-one-markup':
        return {
          policy: DEFAULT_POLICY,
          prices: FLAT_PRICES,
          est: Number.POSITIVE_INFINITY,
          affordable: 0,
          cap: null,
        };
      case 'bad-max-output-tokens':
        return {
          policy: DEFAULT_POLICY,
          prices: FLAT_PRICES,
          est: modelEstimateTokenCredits({
            inputTokens: 10,
            outputTokens: 20,
            inputPricePerToken: 0,
            outputPricePerToken: FLAT_OUT,
          }),
          affordable: modelComputeAffordableTokens(h.credits, FLAT_OUT, 1.0),
          cap: null,
        };
      case 'zero-output-price':
        return {
          policy: DEFAULT_POLICY,
          prices: {
            inputPricePerToken: FLAT_IN,
            outputPricePerToken: 0,
            searchPrice: 0,
          },
          est: Number.POSITIVE_INFINITY,
          affordable: 0,
          cap: null,
        };
      case 'negative-input-price':
        return {
          policy: DEFAULT_POLICY,
          prices: {
            inputPricePerToken: -0.001,
            outputPricePerToken: FLAT_OUT,
            searchPrice: 0,
          },
          est: Number.POSITIVE_INFINITY,
          affordable: modelComputeAffordableTokens(h.credits, FLAT_OUT, 1.0),
          cap: modelCapOutputTokens(1024, h.credits, FLAT_OUT, 1.0),
        };
      case 'db-error-null-policy':
        return {
          policy: null,
          prices: {
            inputPricePerToken: null,
            outputPricePerToken: null,
            searchPrice: null,
          },
          est: Number.POSITIVE_INFINITY,
          affordable: 0,
          cap: null,
        };
      case 'no-from-fallback-policy':
        return {
          policy: DEFAULT_POLICY,
          prices: FLAT_PRICES,
          est: flatEst,
          affordable: modelComputeAffordableTokens(h.credits, FLAT_OUT, 1.0),
          cap: modelCapOutputTokens(1024, h.credits, FLAT_OUT, 1.0),
        };
      case 'unaffordable-tiny-credits':
        return {
          policy: DEFAULT_POLICY,
          prices: {
            inputPricePerToken: FLAT_IN,
            outputPricePerToken: 0.01,
            searchPrice: 0,
          },
          est: modelEstimateTokenCredits({
            inputTokens: 1,
            outputTokens: 1,
            inputPricePerToken: FLAT_IN,
            outputPricePerToken: 0.01,
          }),
          affordable: 1,
          cap: 1,
        };
    }
  },
  reached: (plan) => [plan.history.kind],
  driver: async ({ history: h }, observe) => {
    try {
      const flatIn = 0.000001;
      const flatOut = 0.000005;
      let sb: SupabaseClient;
      let policy: Awaited<ReturnType<typeof readPlanBudgetPolicy>>;
      let prices: Awaited<ReturnType<typeof readModelTokenPrices>>;
      let est: number;
      let affordable: number;
      let cap: number | null;

      if (h.kind === 'valid-flat-price') {
        sb = makeCapDbStub({
          policyRow: {
            markup_multiplier: h.markup,
            daily_limit: 500,
            max_requests_per_day: 20,
          },
          priceRow: {
            input_price_per_token: flatIn,
            input_tiers: [],
            output_price_per_token: flatOut,
            output_tiers: [],
            search_price: 0.035,
          },
        });
        policy = await readPlanBudgetPolicy(sb, 'PRO');
        prices = await readModelTokenPrices(sb, 'gemini-2.5-flash');
        const directOutPrice = await readOutputPricePerToken(
          sb,
          'gemini-2.5-flash'
        );
        if (directOutPrice !== prices.outputPricePerToken) {
          throw new Error('readOutputPricePerToken mismatch');
        }
        est = estimateTokenCredits({
          inputTokens: 100,
          outputTokens: 50,
          reasoningTokens: 25,
          inputPricePerToken: flatIn,
          outputPricePerToken: flatOut,
          markupMultiplier: h.markup,
        });
        affordable = computeAffordableTokens(h.credits, flatOut, h.markup);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-flash',
          4096,
          h.credits,
          h.markup
        );
      } else if (h.kind === 'valid-tiered-price') {
        sb = makeCapDbStub({
          policyRow: {
            markup_multiplier: 0.5,
            daily_limit: null,
            max_requests_per_day: null,
          },
          priceRow: {
            input_price_per_token: flatIn,
            input_tiers: [{ cost: 0.000001 }, { cost: '0.000003' }],
            output_price_per_token: flatOut,
            output_tiers: [{ cost: '0.000002' }, { cost: 0.00001 }],
            search_price: -5,
          },
        });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = await readModelTokenPrices(sb, 'google/gemini-2.5-pro');
        est = estimateTokenCredits({
          inputTokens: 10,
          outputTokens: 20,
          inputPricePerToken: prices.inputPricePerToken!,
          outputPricePerToken: prices.outputPricePerToken!,
        });
        affordable = computeAffordableTokens(
          h.credits,
          prices.outputPricePerToken!
        );
        cap = await capMaxOutputTokensByCredits(
          sb,
          'google/gemini-2.5-pro',
          null,
          h.credits,
          1.0
        );
      } else if (h.kind === 'invalid-tier-entry') {
        sb = makeCapDbStub({
          policyRow: null,
          priceRow: {
            input_tiers: [null, { cost: '   ' }, { cost: {} }],
            output_tiers: [{ cost: 0 }],
            search_price: null,
          },
        });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = await readModelTokenPrices(sb, 'gemini-2.5-pro');
        est = estimateTokenCredits({
          inputPricePerToken: flatIn,
          outputPricePerToken: 0,
        });
        affordable = computeAffordableTokens(h.credits, 0);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-pro',
          1024,
          h.credits
        );
      } else if (h.kind === 'zero-credits' || h.kind === 'negative-credits') {
        const c = h.kind === 'zero-credits' ? 0 : -10;
        sb = makeCapDbStub({
          policyRow: {
            markup_multiplier: 1.0,
            daily_limit: 100,
            max_requests_per_day: 10,
          },
          priceRow: {
            input_price_per_token: flatIn,
            output_price_per_token: flatOut,
            search_price: 0,
          },
        });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = await readModelTokenPrices(sb, 'gemini-2.5-flash');
        est = estimateTokenCredits({
          inputPricePerToken: flatIn,
          outputPricePerToken: flatOut,
        });
        affordable = computeAffordableTokens(c, flatOut);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-flash',
          1024,
          c,
          1.0,
          flatOut
        );
      } else if (h.kind === 'sub-one-markup') {
        sb = makeCapDbStub({
          policyRow: { markup_multiplier: Number.POSITIVE_INFINITY },
          priceRow: {
            input_price_per_token: flatIn,
            output_price_per_token: flatOut,
            search_price: 0,
          },
        });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = await readModelTokenPrices(sb, 'gemini-2.5-flash');
        est = estimateTokenCredits({
          inputPricePerToken: flatIn,
          outputPricePerToken: flatOut,
          markupMultiplier: 0.5,
        });
        affordable = computeAffordableTokens(h.credits, flatOut, 0.5);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-flash',
          1024,
          h.credits,
          0.5,
          flatOut
        );
      } else if (h.kind === 'bad-max-output-tokens') {
        sb = makeCapDbStub({
          policyRow: { markup_multiplier: 1.0 },
          priceRow: {
            input_price_per_token: flatIn,
            output_price_per_token: flatOut,
            search_price: 0,
          },
        });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = await readModelTokenPrices(sb, 'gemini-2.5-flash');
        est = estimateTokenCredits({
          inputTokens: 10,
          outputTokens: 20,
          inputPricePerToken: 0,
          outputPricePerToken: flatOut,
        });
        affordable = computeAffordableTokens(h.credits, flatOut, 1.0);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-flash',
          0,
          h.credits,
          1.0,
          flatOut
        );
      } else if (h.kind === 'zero-output-price') {
        sb = makeCapDbStub({
          policyRow: { markup_multiplier: 1.0 },
          priceRow: {
            input_price_per_token: flatIn,
            output_price_per_token: 0,
            search_price: 0,
          },
        });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = await readModelTokenPrices(sb, 'gemini-2.5-flash');
        est = estimateTokenCredits({
          inputPricePerToken: flatIn,
          outputPricePerToken: 0,
        });
        affordable = computeAffordableTokens(h.credits, 0, 1.0);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-flash',
          1024,
          h.credits,
          1.0,
          0
        );
      } else if (h.kind === 'negative-input-price') {
        sb = makeCapDbStub({
          policyRow: { markup_multiplier: 1.0 },
          priceRow: {
            input_price_per_token: -0.001,
            output_price_per_token: flatOut,
            search_price: 0,
          },
        });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = await readModelTokenPrices(sb, 'gemini-2.5-flash');
        est = estimateTokenCredits({
          inputPricePerToken: -0.001,
          outputPricePerToken: flatOut,
        });
        affordable = computeAffordableTokens(h.credits, flatOut, 1.0);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-flash',
          1024,
          h.credits,
          1.0,
          flatOut
        );
      } else if (h.kind === 'db-error-null-policy') {
        sb = makeCapDbStub({
          policyError: { message: 'db down' },
          priceError: { message: 'db down' },
        });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = await readModelTokenPrices(sb, 'gemini-2.5-flash');
        est = estimateTokenCredits({
          inputPricePerToken: Number.NaN,
          outputPricePerToken: flatOut,
        });
        affordable = computeAffordableTokens(Number.NaN, flatOut, 1.0);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-flash',
          1024,
          h.credits,
          1.0
        );
      } else if (h.kind === 'no-from-fallback-policy') {
        sb = makeCapDbStub({ omitFrom: true });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = {
          inputPricePerToken: flatIn,
          outputPricePerToken: flatOut,
          searchPrice: 0,
        };
        est = estimateTokenCredits({
          inputPricePerToken: flatIn,
          outputPricePerToken: flatOut,
        });
        affordable = computeAffordableTokens(h.credits, flatOut, 1.0);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-flash',
          1024,
          h.credits,
          1.0,
          flatOut
        );
      } else {
        sb = makeCapDbStub({
          policyRow: { markup_multiplier: 1.0 },
          priceRow: {
            input_price_per_token: flatIn,
            output_price_per_token: 0.01,
            search_price: 0,
          },
        });
        policy = await readPlanBudgetPolicy(sb, 'FREE');
        prices = await readModelTokenPrices(sb, 'gemini-2.5-pro');
        est = estimateTokenCredits({
          inputTokens: 1,
          outputTokens: 1,
          inputPricePerToken: flatIn,
          outputPricePerToken: 0.01,
        });
        affordable = computeAffordableTokens(100, 0.01, 1.0);
        cap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-pro',
          1024,
          100,
          1.0,
          0.01
        );
        const unaffordableCap = await capMaxOutputTokensByCredits(
          sb,
          'gemini-2.5-pro',
          1024,
          0.0001,
          1.0,
          0.01
        );
        if (unaffordableCap !== null) {
          throw new Error('expected null for unaffordable tiny credits');
        }
      }

      observe('policy', policy);
      observe('prices', prices);
      observe('est', est);
      observe('affordable', affordable);
      observe('cap', cap);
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
      differs('policy', 'plan-budget-policy', get('policy'), expected.policy) ??
      differs('prices', 'model-token-prices', get('prices'), expected.prices) ??
      differs('est', 'estimate-token-credits', get('est'), expected.est) ??
      differs(
        'affordable',
        'affordable-tokens',
        get('affordable'),
        expected.affordable
      ) ??
      differs('cap', 'cap-output-tokens', get('cap'), expected.cap) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'rejects authorizing tokens when remaining credits are zero',
      law: 'cap-output-tokens',
      history: { constructed: 'zero-credits' },
      corrupt: (trace) =>
        trace.map((o) => (o.checkpoint === 'cap' ? { ...o, value: 1024 } : o)),
    },
    {
      name: 'rejects sub-1x markup discounting credit cost',
      law: 'estimate-token-credits',
      history: { constructed: 'sub-one-markup' },
      corrupt: (trace) =>
        trace.map((o) => (o.checkpoint === 'est' ? { ...o, value: 0 } : o)),
    },
  ],
});
