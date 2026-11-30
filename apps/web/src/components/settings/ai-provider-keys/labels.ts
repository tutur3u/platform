import type { WorkspaceAiProvider } from '@tuturuuu/internal-api/ai-provider-keys';

/** Provider product names; not translated. */
export const PROVIDER_NAMES: Readonly<Record<WorkspaceAiProvider, string>> = {
  anthropic: 'Anthropic',
  google: 'Google Gemini',
  openai: 'OpenAI',
};
