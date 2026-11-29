import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Json, TablesInsert } from '@tuturuuu/types';
import { callGatewayCatalogRpc } from './gateway-catalog-database';
import { runGatewayCatalogSync } from './gateway-catalog-sync';

export type GatewayModelSyncSource =
  | 'tuturuuu-production-public'
  | 'vercel-gateway';

type AIGatewayModelInsert = TablesInsert<
  { schema: 'private' },
  'ai_gateway_models'
>;

interface PublicGatewayModel {
  cache_read_price_per_token?: number | string | null;
  cache_write_price_per_token?: number | string | null;
  context_window?: number | null;
  description?: string | null;
  id: string;
  image_gen_price?: number | string | null;
  input_price_per_token?: number | string | null;
  input_tiers?: unknown;
  is_enabled?: boolean | null;
  max_tokens?: number | null;
  name?: string | null;
  output_price_per_token?: number | string | null;
  output_tiers?: unknown;
  pricing_raw?: unknown;
  provider?: string | null;
  released_at?: string | null;
  search_price?: number | string | null;
  synced_at?: string | null;
  tags?: string[] | null;
  type?: string | null;
  web_search_price?: number | string | null;
}

interface PublicModelsResponse {
  data?: PublicGatewayModel[];
  pagination?: {
    limit: number;
    page: number;
    total: number;
  };
}

interface SyncResult {
  synced: number;
  new: number;
  updated: number;
  errors: string[];
}

const TUTURUUU_PRODUCTION_PUBLIC_MODELS_URL =
  'https://tuturuuu.com/api/v1/infrastructure/ai/models';
const PUBLIC_MODELS_PAGE_SIZE = 100;
const UPSERT_BATCH_SIZE = 100;
const SELECT_BATCH_SIZE = 1000;

function isImageGenModelId(id: string): boolean {
  return (
    id.startsWith('google/imagen-') || id === 'google/gemini-2.5-flash-image'
  );
}

function toNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toNullableNumber(
  value: number | string | null | undefined
): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toNullableJson(value: unknown): Json | null {
  return value === null || value === undefined ? null : (value as Json);
}

function resolveGatewayModelMaxTokens(
  id: string,
  maxTokens: number | null | undefined
): number | null {
  if (id === 'google/gemini-embedding-2') {
    return 3072;
  }

  return maxTokens ?? null;
}

async function fetchTuturuuuProductionPublicModels(): Promise<
  PublicGatewayModel[]
> {
  const models: PublicGatewayModel[] = [];

  for (let page = 1; page <= 100; page++) {
    const url = new URL(TUTURUUU_PRODUCTION_PUBLIC_MODELS_URL);
    url.searchParams.set('format', 'paginated');
    url.searchParams.set('limit', String(PUBLIC_MODELS_PAGE_SIZE));
    url.searchParams.set('page', String(page));
    url.searchParams.set('type', 'all');

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `Failed to fetch Tuturuuu production public models: ${response.status} ${response.statusText}`
      );
    }

    const json = (await response.json()) as
      | PublicGatewayModel[]
      | PublicModelsResponse;

    if (Array.isArray(json)) {
      return json;
    }

    const pageModels = Array.isArray(json.data) ? json.data : [];
    models.push(...pageModels);

    const total = json.pagination?.total;
    if (
      pageModels.length < PUBLIC_MODELS_PAGE_SIZE ||
      (typeof total === 'number' && models.length >= total)
    ) {
      break;
    }
  }

  return models;
}

async function fetchExistingModelIds(
  sbAdmin: SupabaseClient
): Promise<Set<string>> {
  const existingIdSet = new Set<string>();
  const privateDb = sbAdmin.schema('private');

  for (let from = 0; ; from += SELECT_BATCH_SIZE) {
    const { data, error } = await privateDb
      .from('ai_gateway_models')
      .select('id')
      .range(from, from + SELECT_BATCH_SIZE - 1);

    if (error) {
      throw new Error(
        `Failed to fetch existing gateway models: ${error.message}`
      );
    }

    for (const row of (data ?? []) as Array<{ id: string }>) {
      existingIdSet.add(row.id);
    }

    if (!data || data.length < SELECT_BATCH_SIZE) {
      break;
    }
  }

  return existingIdSet;
}

function mapTuturuuuProductionPublicModel(
  m: PublicGatewayModel
): AIGatewayModelInsert {
  const provider = m.provider || m.id.split('/')[0] || 'unknown';
  const modelName = m.id.split('/').slice(1).join('/') || m.id;

  return {
    id: m.id,
    name: m.name || modelName,
    provider,
    description: m.description ?? null,
    type: m.type || 'language',
    context_window: m.context_window ?? null,
    max_tokens: resolveGatewayModelMaxTokens(m.id, m.max_tokens),
    tags: m.tags ?? [],
    input_price_per_token: toNumber(m.input_price_per_token),
    output_price_per_token: toNumber(m.output_price_per_token),
    input_tiers: toNullableJson(m.input_tiers),
    output_tiers: toNullableJson(m.output_tiers),
    cache_read_price_per_token: toNullableNumber(m.cache_read_price_per_token),
    cache_write_price_per_token: toNullableNumber(
      m.cache_write_price_per_token
    ),
    web_search_price: toNullableNumber(m.web_search_price),
    image_gen_price:
      toNullableNumber(m.image_gen_price) ??
      (isImageGenModelId(m.id) ? 0.0001 : null),
    released_at: m.released_at ?? null,
    pricing_raw: toNullableJson(m.pricing_raw),
    search_price: toNullableNumber(m.search_price),
    synced_at: new Date().toISOString(),
    ...(typeof m.is_enabled === 'boolean' ? { is_enabled: m.is_enabled } : {}),
  };
}

/**
 * Fetches model data from the selected catalog and upserts into ai_gateway_models.
 * Vercel Gateway sync preserves enablement; production-public sync mirrors it
 * when the public catalog includes is_enabled.
 */
export async function syncGatewayModels(
  sbAdmin: SupabaseClient,
  options: { source?: GatewayModelSyncSource; actorId?: string } = {}
): Promise<SyncResult> {
  const result: SyncResult = { synced: 0, new: 0, updated: 0, errors: [] };
  const source = options.source ?? 'vercel-gateway';

  if (source === 'vercel-gateway') {
    const report = await runGatewayCatalogSync({
      actorId: options.actorId,
      apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.VERCEL_OIDC_TOKEN,
      call: (args) =>
        callGatewayCatalogRpc(sbAdmin, 'ai_model_catalog_sync', args),
    });
    if (report.status !== 'succeeded') {
      result.errors.push(`Gateway catalog sync: ${report.status}`);
      return result;
    }
    return {
      synced: report.synced ?? 0,
      new: report.new ?? 0,
      updated: report.updated ?? 0,
      errors: [],
    };
  }

  const rows = (await fetchTuturuuuProductionPublicModels()).map(
    mapTuturuuuProductionPublicModel
  );

  if (rows.length === 0) {
    result.errors.push('No models returned from gateway');
    return result;
  }

  const existingIdSet = await fetchExistingModelIds(sbAdmin);
  const privateDb = sbAdmin.schema('private');

  for (let i = 0; i < rows.length; i += UPSERT_BATCH_SIZE) {
    const batch = rows.slice(i, i + UPSERT_BATCH_SIZE);
    const { error } = await privateDb
      .from('ai_gateway_models')
      .upsert(batch, { onConflict: 'id' });

    if (error) {
      result.errors.push(`Batch ${i / UPSERT_BATCH_SIZE}: ${error.message}`);
    } else {
      for (const row of batch) {
        result.synced++;
        if (existingIdSet.has(row.id)) {
          result.updated++;
        } else {
          result.new++;
        }
      }
    }
  }

  return result;
}
