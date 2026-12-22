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
  inputTiers?: PriceTier[];
  outputTiers?: PriceTier[];
}

export interface CatalogSnapshot {
  updatedAt: number;
  models: CatalogModel[];
}
