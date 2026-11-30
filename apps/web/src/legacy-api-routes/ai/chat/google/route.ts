import { createPOST } from '@tuturuuu/ai/chat/google/route';
import {
  resolveWebChatAiProviderBroker,
  webAiProviderBrokerPolicy,
} from '@/lib/web-identity-abuse-guard';

const POST = createPOST({
  brokerPolicy: webAiProviderBrokerPolicy,
  resolveProviderBroker: resolveWebChatAiProviderBroker,
  serverAPIKeyFallback: true,
});

export { POST };
