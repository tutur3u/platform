export const CATALOG_URL = 'https://ai-gateway.vercel.sh/v1/models';
export const CLOUD_CATALOG_PROVIDERS = ['google', 'openai', 'anthropic'] as const;
export type CatalogProvider = (typeof CLOUD_CATALOG_PROVIDERS)[number];

export interface PriceTier {
  cost: string;
  min: number;
  max?: number;
}

export interface CatalogModel {
  id: string;
  provider: CatalogProvider;
  model: string;
  name: string;
  context: number;
  capabilities: string[];
  input?: string;
  output?: string;
  /** Input the provider had kept from an earlier request, and input it keeps for the next one, for its shortest time. */
  cacheRead?: string;
  cacheWrite?: string;
  inputTiers?: PriceTier[];
  outputTiers?: PriceTier[];
  cacheReadTiers?: PriceTier[];
  cacheWriteTiers?: PriceTier[];
}

export interface CatalogSnapshot {
  updatedAt: number;
  models: CatalogModel[];
}
