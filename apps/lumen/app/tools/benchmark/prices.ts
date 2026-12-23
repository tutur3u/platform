/**
 * What the closed models cost, copied by hand from their makers' own price pages. Amounts are whole
 * billionths of a dollar per token, so no sum is ever rounded: 1 dollar per million tokens is 1,000.
 */
export const NANO = 1_000_000_000;

export type PaidProvider = 'openai' | 'anthropic' | 'google';

interface Rates {
  /** The first day these hold, a day early where a maker does not name the time zone. */
  since: string;
  input: number;
  cacheRead: number;
  /** Text the maker stores to answer the next question faster. Some charge more for it than for input. */
  cacheWrite: number;
  output: number;
}

export interface PaidModel {
  provider: PaidProvider;
  id: string;
  name: string;
  maker: string;
  /** Oldest first. */
  rates: readonly Rates[];
  /** Above this many input tokens a higher price applies, so no question may be longer. */
  inputLimit: number;
  /**
   * The most output that can be charged, whatever limit a request asks for. `null` where the maker keeps to
   * the limit in the request.
   */
  outputCeiling: number | null;
  source: string;
  /** The day a person or agent last read the source. */
  checked: string;
}

export const PAID_MODELS: readonly PaidModel[] = [
  {
    provider: 'openai', id: 'gpt-6-luna', name: 'GPT-6 Luna', maker: 'OpenAI',
    rates: [{ since: '2026-12-23', input: 100, cacheRead: 10, cacheWrite: 125, output: 500 }],
    inputLimit: 100_000, outputCeiling: null,
    source: 'https://developers.openai.com/docs/models/gpt-6-luna', checked: '2026-12-23',
  },
  {
    provider: 'anthropic', id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', maker: 'Anthropic',
    // The dearer of its two prices for stored text is kept: it depends on how long the text is stored.
    rates: [{ since: '2026-12-23', input: 100, cacheRead: 10, cacheWrite: 200, output: 500 }],
    inputLimit: 100_000, outputCeiling: null,
    source: 'https://platform.claude.com/docs/en/about-claude/pricing', checked: '2026-12-23',
  },
  {
    provider: 'google', id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', maker: 'Google',
    rates: [
      { since: '2026-12-23', input: 750, cacheRead: 75, cacheWrite: 750, output: 3_750 },
      { since: '2026-12-31', input: 1_500, cacheRead: 150, cacheWrite: 1_500, output: 7_500 },
    ],
    // People report about twice the requested limit in hidden reasoning, all of it charged. Only the model's own limit is certain.
    inputLimit: 100_000, outputCeiling: 65_536,
    source: 'https://ai.google.dev/gemini-api/docs/pricing', checked: '2026-12-23',
  },
];

/** A price is looked up again after this many days. */
const FRESH_DAYS = 30;
const DAY = 86_400_000;
const dayAt = (time: number) => new Date(time).toISOString().slice(0, 10);

export interface Price extends Omit<Rates, 'since'> { model: PaidModel }

export class NoPrice extends Error {
  constructor(problem: string) {
    super(problem);
    this.name = 'NoPrice';
  }
}

/** The price of a model today. No price, an impossible one or one nobody checked lately means no request. */
export function priceOf(id: string, now = Date.now(), models: readonly PaidModel[] = PAID_MODELS): Price {
  const model = models.find((item) => item.id === id);
  if (!model) throw new NoPrice(`No price is known for ${id}. Add it to tools/benchmark/prices.ts first.`);
  const checked = Date.parse(`${model.checked}T00:00:00Z`);
  // The other way round, so a day that cannot be read is refused too.
  if (!(now >= checked - DAY && now - checked <= FRESH_DAYS * DAY)) throw new NoPrice(`The price of ${id} was last checked on ${model.checked}. Check it again at ${model.source}.`);
  // The day furthest ahead on Earth, as a price on record only ever goes up.
  const today = dayAt(now + DAY / 2 + 2 * 3_600_000);
  const rates = model.rates.filter(({ since }) => since <= today).at(-1);
  if (!rates) throw new NoPrice(`No price of ${id} holds yet.`);
  const { input, cacheRead, cacheWrite, output } = rates;
  if (![input, cacheRead, cacheWrite, output, model.inputLimit, model.outputCeiling ?? 1].every((value) => Number.isSafeInteger(value) && value > 0)) {
    throw new NoPrice(`The price of ${id} is not complete.`);
  }
  return { model, input, cacheRead, cacheWrite, output };
}

/** Added around a question by the service itself, far more than any of them uses. */
const HIDDEN_INPUT = 1_024;

/**
 * The most one request can cost. A token is at least one byte of the request, so its size in bytes can never
 * be less than its size in tokens.
 */
export function highestCost(price: Price, requestBytes: number, maxOutputTokens: number): number {
  if (!Number.isSafeInteger(requestBytes) || requestBytes <= 0 || !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens <= 0) throw new NoPrice('The size of the request is not known.');
  const input = requestBytes + HIDDEN_INPUT;
  if (input > price.model.inputLimit) throw new NoPrice('The request is too long for the price on record.');
  return input * Math.max(price.input, price.cacheWrite, price.cacheRead) + Math.max(maxOutputTokens, price.model.outputCeiling ?? 0) * price.output;
}

export interface PaidUsage { input: number; cacheRead: number; cacheWrite: number | null; output: number }

/** Below this many tokens none of these makers stores a question. */
const NEVER_STORED = 1_024;

/** What a finished request cost, from the maker's own count. Undefined unless every number makes sense. */
export function realCost(price: Price, { input, cacheRead, cacheWrite, output }: PaidUsage): number | undefined {
  if (![input, output].every((value) => Number.isSafeInteger(value) && value > 0)) return;
  if (![cacheRead, cacheWrite ?? 0].every((value) => Number.isSafeInteger(value) && value >= 0)) return;
  // Where the maker does not say what it stored, everything it could have stored counts at that price.
  const written = cacheWrite ?? (input < NEVER_STORED || price.cacheWrite <= price.input ? 0 : input - cacheRead);
  const plain = input - cacheRead - written;
  if (plain < 0) return;
  return plain * price.input + cacheRead * price.cacheRead + written * price.cacheWrite + output * price.output;
}

export const dollars = (nano: number) => nano / NANO;
/** Rounded up, so what is shown is never less than what was counted. */
export const showDollars = (nano: number) => `US$${(Math.ceil(nano / (NANO / 10_000)) / 10_000).toFixed(4)}`;
