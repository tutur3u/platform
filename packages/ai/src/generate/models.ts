import { toLegacyTokenPricing } from '../credits/token-usage';

type TokenPrice = {
  per1MInputTokens: number;
  per1MOutputTokens: number;
  per1MReasoningTokens: number;
};

const price = (input: number, output: number): TokenPrice => ({
  per1MInputTokens: input,
  per1MOutputTokens: output,
  per1MReasoningTokens: output,
});

/** Prices of the models that answer requests. */
const RUNNING_MODELS: ReadonlyMap<string, TokenPrice> = new Map([
  ['gemini-2.5-flash-lite', price(0.1, 0.4)],
  ['gemini-3.1-flash-lite', price(0.25, 1.5)],
  ['gemini-3.5-flash-lite', price(0.3, 2.5)],
  ['gemini-3.8-flash', price(0.75, 3.75)],
]);

/**
 * The names a caller may send. They match the access key scopes, so they stay
 * valid when the model behind them changes; `price` is the most a caller who
 * sends that name pays.
 */
const REQUEST_NAMES: ReadonlyMap<string, { price: TokenPrice; runs: string }> =
  new Map([
    [
      'gemini-2.0-flash',
      { price: price(0.1, 0.4), runs: 'gemini-2.5-flash-lite' },
    ],
    [
      'gemini-2.0-flash-lite',
      { price: price(0.075, 0.3), runs: 'gemini-2.5-flash-lite' },
    ],
    [
      'gemini-2.5-flash',
      { price: price(0.3, 2.5), runs: 'gemini-3.5-flash-lite' },
    ],
    [
      'gemini-2.5-flash-lite',
      { price: price(0.1, 0.4), runs: 'gemini-2.5-flash-lite' },
    ],
    ['gemini-2.5-pro', { price: price(1.25, 10), runs: 'gemini-3.8-flash' }],
  ]);

const DEFAULT_REQUEST_NAME = 'gemini-2.0-flash-lite';
const DEFAULT_RUNNING_NAME = 'gemini-2.5-flash-lite';

export const REQUEST_MODEL_NAMES = [...REQUEST_NAMES.keys()];

export type RequestedModel = { name: string; runs: string };

/**
 * The model to run for the name a caller sent, or why it is refused. The key
 * must allow the sent name itself, never only the model behind it.
 */
export function resolveRequestedModel(
  sent: unknown,
  scopes: readonly string[]
): RequestedModel | { allowed: readonly string[]; name: string } {
  const sentName =
    typeof sent === 'string' ? sent.trim().replace(/^google\//u, '') : '';
  const name = sentName || DEFAULT_REQUEST_NAME;
  const request = REQUEST_NAMES.get(name);
  if (!request) return { allowed: REQUEST_MODEL_NAMES, name };

  const permitted =
    scopes.includes(name) ||
    // Without a name, a key for the default model itself is enough.
    (!sentName && scopes.includes(DEFAULT_RUNNING_NAME));
  return permitted ? { name, runs: request.runs } : { allowed: scopes, name };
}

export function isRunningModel(model: string) {
  return RUNNING_MODELS.has(model);
}

type Usage = Parameters<typeof toLegacyTokenPricing>[0];

function costOf(prices: TokenPrice, usage: Usage) {
  const tokens = toLegacyTokenPricing(usage);
  const inputCost = (tokens.inputTokens / 1_000_000) * prices.per1MInputTokens;
  const outputCost =
    (tokens.outputTokens / 1_000_000) * prices.per1MOutputTokens;
  const reasoningCost =
    (tokens.reasoningTokens / 1_000_000) * prices.per1MReasoningTokens;
  return {
    inputCost,
    outputCost,
    reasoningCost,
    totalCost: inputCost + outputCost + reasoningCost,
  };
}

/**
 * Prices the model that ran, but never above the price of the name the caller
 * sent. `billedModel` is the one whose price applies.
 */
export function priceGeneration(
  requestName: string,
  ranModel: string,
  usage: Usage
) {
  const ran = RUNNING_MODELS.get(ranModel);
  const requested = REQUEST_NAMES.get(requestName);
  if (!ran || !requested) throw new Error('Unpriced model');

  const ranCost = costOf(ran, usage);
  const requestedCost = costOf(requested.price, usage);
  return ranCost.totalCost <= requestedCost.totalCost
    ? { billedModel: ranModel, cost: ranCost }
    : { billedModel: requestName, cost: requestedCost };
}
