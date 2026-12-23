/** Models on the internet that can find related records. Another provider is one more entry here and one in `cloud.ts`. */
export interface CloudEmbeddingModel {
  id: string;
  name: string;
  /** Numbers per record. Google recommends 768, 1536 or 3072, and scores 768 within 0.2 points of the others. */
  dimensions: number;
  /** The letters of one record that are sent: what surely fits in the model's limit in English and Vietnamese. */
  chars: number;
  /** US dollars for a million tokens on the paid tier. */
  price: number;
}

export interface CloudEmbeddingProvider {
  id: 'google';
  label: string;
  /** Who gets the text, as people know them. */
  company: string;
  /** Name of the stored key. */
  secret: string;
  /** The only address that gets the key and the text. Fixed in code. */
  host: string;
  terms: string;
  models: readonly CloudEmbeddingModel[];
}

/** Limits and prices from ai.google.dev/gemini-api/docs/embeddings and /pricing, read on 23 December 2026. */
export const CLOUD_EMBEDDINGS: readonly CloudEmbeddingProvider[] = [{
  id: 'google', label: 'Google Gemini', company: 'Google', secret: 'google',
  host: 'generativelanguage.googleapis.com', terms: 'https://ai.google.dev/gemini-api/terms',
  models: [
    { id: 'gemini-embedding-2', name: 'Gemini Embedding 2', dimensions: 768, chars: 16_000, price: 0.2 },
    { id: 'gemini-embedding-001', name: 'Gemini Embedding 001', dimensions: 768, chars: 4_000, price: 0.15 },
  ],
}];

export const cloudProvider = (id: unknown) => CLOUD_EMBEDDINGS.find((item) => item.id === id);
export const cloudModel = (provider: unknown, model: unknown) => cloudProvider(provider)?.models.find((item) => item.id === model);

/** On the high side: English has about 4 letters a token, and Vietnamese about 3. */
export const roughTokens = (letters: number) => Math.ceil(letters / 3);
export const cloudCost = (model: CloudEmbeddingModel, tokens: number) => (tokens * model.price) / 1_000_000;

/** What the usage page counts with, because the model catalog has only models that write text. */
export function cloudRate(provider: string, model: string) {
  const found = cloudModel(provider, model);
  return found && { input: String(found.price / 1_000_000), output: '0' };
}
