import { z } from 'zod';
import { CLOUD_CATALOG_PROVIDERS, type CatalogModel, type CatalogProvider } from './types';

const price = z.string().max(24).regex(/^\d+(?:\.\d+)?$/);
const tier = z.object({ cost: price, min: z.number().int().nonnegative(), max: z.number().int().positive().optional() });
const row = z.object({
  id: z.string().regex(/^[\w-]+\/[\w.-]{1,140}$/), name: z.string().min(1).max(140), type: z.literal('language'),
  context_window: z.number().int().nonnegative(), tags: z.array(z.string().max(70)).max(50).optional(),
  modalities: z.object({ output: z.array(z.string()), input: z.array(z.string()) }).optional(),
  pricing: z.object({
    input: price.optional(), output: price.optional(),
    input_cache_read: price.optional(), input_cache_write: price.optional(),
    input_tiers: z.array(tier).max(20).optional(), output_tiers: z.array(tier).max(20).optional(),
    input_cache_read_tiers: z.array(tier).max(20).optional(), input_cache_write_tiers: z.array(tier).max(20).optional(),
  }).optional(),
});

export function parseGateway(payload: unknown): CatalogModel[] {
  if (!payload || typeof payload !== 'object' || !('data' in payload) || !Array.isArray(payload.data)) return [];
  const models = new Map<string, CatalogModel>();
  for (const value of payload.data.slice(0, 2_000)) {
    const parsed = row.safeParse(value);
    if (!parsed.success) continue;
    const data = parsed.data;
    const [namespace, id] = data.id.split('/') as [string, string];
    const provider = CLOUD_CATALOG_PROVIDERS.find((item) => item === namespace);
    if (!provider || !id || (data.modalities && (!data.modalities.input.includes('text') || !data.modalities.output.includes('text')))) continue;
    models.set(data.id, {
      id: data.id, provider, model: directModel(provider, id), name: data.name,
      context: data.context_window, capabilities: data.tags ?? [],
      input: data.pricing?.input, output: data.pricing?.output,
      inputTiers: data.pricing?.input_tiers, outputTiers: data.pricing?.output_tiers,
      cacheRead: data.pricing?.input_cache_read, cacheWrite: data.pricing?.input_cache_write,
      cacheReadTiers: data.pricing?.input_cache_read_tiers, cacheWriteTiers: data.pricing?.input_cache_write_tiers,
    });
  }
  return [...models.values()];
}

function directModel(provider: CatalogProvider, value: string) {
  return provider === 'anthropic' ? value.replace(/(\d)\.(\d)/g, '$1-$2') : value;
}
