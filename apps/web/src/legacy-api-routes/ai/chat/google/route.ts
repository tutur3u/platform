import { createPOST } from '@tuturuuu/ai/chat/google/route';
import { resolveWebAiProviderBroker } from '@/lib/web-identity-abuse-guard';

const POST = createPOST({
  // Web chat uses the legacy environment key until the provider-key rollout binds WebSecrets.
  brokerPolicy: 'legacy-env',
  resolveProviderBroker: resolveWebAiProviderBroker,
  serverAPIKeyFallback: true,
});

export { POST };
