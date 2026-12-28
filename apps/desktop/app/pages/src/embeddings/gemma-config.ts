export const GEMMA = {
  name: 'EmbeddingGemma 2',
  model: 'embeddinggemma-2-q8_0',
  ollama: 'embeddinggemma-2:270m-q8_0-text',
  ollamaDigest: 'c21dd30c1e38444d3b4faa091407b6fa97221447b4965d74931d43d7f09bbbfd',
  ollamaBytes: 303_957_280,
  lmstudio: 'ggml-org/embeddinggemma-2-GGUF',
  source: 'https://huggingface.co/google/embeddinggemma-2',
  license: 'https://www.apache.org/licenses/LICENSE-2.0',
  artifact: {
    url: 'https://huggingface.co/ggml-org/embeddinggemma-2-GGUF/resolve/6ea3e3a309d12a4779cfda98b8c19800d2d5da71/embeddinggemma-2-Q8_0.gguf',
    bytes: 309_855_456,
    digest: '2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135',
  },
} as const;

export type EmbeddingPurpose = 'record' | 'query';

export function gemmaInput(text: string, purpose: EmbeddingPurpose) {
  return purpose === 'query'
    ? `task: search result | query: ${text}`
    : `title: none | text: ${text}`;
}
