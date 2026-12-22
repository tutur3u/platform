import { standalone } from '../standalone';

export const EMBEDDING_PROVIDERS = ['off', 'builtin', 'ollama', 'lmstudio'] as const;
export type EmbeddingProvider = (typeof EMBEDDING_PROVIDERS)[number];

export function embeddingProvider(value: unknown): EmbeddingProvider {
  if (standalone && value === 'builtin') return 'off';
  return EMBEDDING_PROVIDERS.find((provider) => provider === value) ?? 'off';
}
