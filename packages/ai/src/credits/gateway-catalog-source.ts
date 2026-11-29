import type { Json } from '@tuturuuu/types';
import { z } from 'zod';

export const GATEWAY_CATALOG_URL = 'https://ai-gateway.vercel.sh/v1/models';
export const MAX_GATEWAY_CATALOG_ROWS = 1500;
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 5_000;

export const gatewayCatalogModelId = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.:/-]*$/u);

const price = z
  .string()
  .regex(/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/iu)
  .transform(Number)
  .pipe(z.number().min(0).lt(1000));
const pricingSchema = z.looseObject({
  input: price.optional(),
  output: price.optional(),
  input_cache_read: price.optional(),
  input_cache_write: price.optional(),
  web_search: price.optional(),
  image: price.optional(),
});
const tokenCount = z.number().int().nonnegative().max(2_147_483_647);
const snapshotSchema = z.object({
  object: z.literal('list'),
  has_more: z.literal(false).optional(),
  next: z.null().optional(),
  data: z
    .array(
      z.object({
        id: gatewayCatalogModelId,
        name: z.string().min(1).max(250),
        owned_by: z.string().min(1).max(100),
        description: z.string().max(20_000).nullish(),
        type: z.string().min(1).max(40),
        context_window: tokenCount.nullish(),
        max_tokens: tokenCount.nullish(),
        released: z.number().int().nonnegative().max(4_102_444_800).nullish(),
        tags: z.array(z.string().max(100)).max(200).nullish(),
        pricing: pricingSchema,
      })
    )
    .min(1)
    .max(MAX_GATEWAY_CATALOG_ROWS),
});

class CatalogUpstreamError extends Error {
  constructor(readonly retryable: boolean) {
    super('Gateway catalog request failed');
  }
}

async function readSnapshot(response: Response) {
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new CatalogUpstreamError(
      response.status === 429 || response.status >= 500
    );
  }
  const reader = response.body?.getReader();
  if (!reader) throw new CatalogUpstreamError(false);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_CATALOG_BYTES) throw new CatalogUpstreamError(false);
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    void reader.cancel().catch(() => undefined);
  }

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new CatalogUpstreamError(false);
  }
  const parsed = snapshotSchema.safeParse(json);
  if (!parsed.success) throw new CatalogUpstreamError(false);
  if (
    new Set(parsed.data.data.map(({ id }) => id)).size !==
    parsed.data.data.length
  )
    throw new CatalogUpstreamError(false);

  // Keep exact provider pricing strings and tier metadata for billing readers.
  const raw = json as { data: Array<{ pricing: Record<string, Json> }> };
  return parsed.data.data.map((model, index) => {
    const { pricing } = model;
    const pricingRaw = raw.data[index]!.pricing;
    return {
      id: model.id,
      name: model.name,
      provider: model.owned_by,
      description: model.description ?? null,
      type: model.type,
      context_window: model.context_window ?? null,
      max_tokens:
        model.id === 'google/gemini-embedding-2'
          ? 3072
          : (model.max_tokens ?? null),
      tags: model.tags ?? [],
      input_price_per_token: pricing.input ?? 0,
      output_price_per_token: pricing.output ?? 0,
      input_tiers: pricingRaw.input_tiers ?? null,
      output_tiers: pricingRaw.output_tiers ?? null,
      cache_read_price_per_token: pricing.input_cache_read ?? null,
      cache_write_price_per_token: pricing.input_cache_write ?? null,
      web_search_price: pricing.web_search ?? null,
      search_price: pricing.web_search ?? null,
      image_gen_price:
        pricing.image ??
        (model.id.startsWith('google/imagen-') ||
        model.id === 'google/gemini-2.5-flash-image'
          ? 0.0001
          : null),
      released_at: model.released
        ? new Date(model.released * 1000).toISOString()
        : null,
      pricing_raw: pricingRaw,
    };
  });
}

export async function fetchGatewayCatalog(
  options: { fetch?: typeof fetch; apiKey?: string; signal?: AbortSignal } = {}
) {
  const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  const response = await (options.fetch ?? fetch)(GATEWAY_CATALOG_URL, {
    headers: options.apiKey
      ? { Authorization: `Bearer ${options.apiKey}` }
      : {},
    cache: 'no-store',
    redirect: 'error',
    signal: options.signal ? AbortSignal.any([signal, options.signal]) : signal,
  });
  return readSnapshot(response);
}

export function canRetryGatewayCatalog(error: unknown) {
  return error instanceof CatalogUpstreamError
    ? error.retryable
    : error instanceof TypeError ||
        (error instanceof DOMException && error.name === 'TimeoutError');
}
