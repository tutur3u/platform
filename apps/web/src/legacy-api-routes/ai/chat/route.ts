import { createPOST } from '@tuturuuu/ai/chat/google/route';
import { resolveWebAiProviderBroker } from '@/lib/web-identity-abuse-guard';

// Unified chat endpoint — accepts any gateway model ID (e.g. "google/gemini-2.5-flash").
// The Google route's createPOST already handles full gateway model IDs via the
// `model.includes('/')` check, so it works as a universal handler.
const POST = createPOST({
  // Web chat uses the legacy environment key until the provider-key rollout binds WebSecrets.
  brokerPolicy: 'legacy-env',
  resolveProviderBroker: resolveWebAiProviderBroker,
  serverAPIKeyFallback: true,
});

export { POST };
