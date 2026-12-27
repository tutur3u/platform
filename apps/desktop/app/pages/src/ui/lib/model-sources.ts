/** Where models come from, in display order. Each one has its own page in Settings > Models. */
export const MODEL_SOURCES = [
  { part: 'ollama', id: 'ollama', label: 'Ollama', words: '' },
  { part: 'lmstudio', id: 'lmstudio', label: 'LM Studio', words: 'lmstudio' },
  { part: 'openai', id: 'openai', label: 'OpenAI', words: 'gpt chatgpt' },
  { part: 'anthropic', id: 'anthropic', label: 'Anthropic', words: 'claude' },
  { part: 'google', id: 'google', label: 'Google Gemini', words: '' },
  { part: 'tuturuuu', id: 'tuturuuu-ai', label: 'Tuturuuu AI Studio', words: '' },
] as const;
export type ModelSource = (typeof MODEL_SOURCES)[number];

/** The page of one source, from the end of its address. */
export const modelSource = (part?: string): ModelSource | undefined => MODEL_SOURCES.find((item) => item.part === part);

/** The end of the address of a provider's page. Without one, the address opens the overview. */
export const sourcePart = (provider: string) => MODEL_SOURCES.find((item) => item.id === provider)?.part;

/** Pages about this computer, beside the sources. Their names and search words are translated. */
export const MODEL_TOOLS = [
  { part: 'hardware', title: 'models.hardware', words: 'models.hardwareWords' },
  { part: 'engines', title: 'models.engines', words: 'models.enginesWords' },
] as const;
export type ModelTool = (typeof MODEL_TOOLS)[number];
export const modelTool = (part?: string): ModelTool | undefined => MODEL_TOOLS.find((item) => item.part === part);
