import type { resolveChatReasoningSettings } from './reasoning-settings';

export function createGoogleChatProviderOptions({
  thinkingConfig,
}: ReturnType<typeof resolveChatReasoningSettings>) {
  const options = {
    ...(thinkingConfig ? { thinkingConfig } : {}),
    safetySettings: [
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
    ],
  };
  return { google: options, vertex: options };
}
