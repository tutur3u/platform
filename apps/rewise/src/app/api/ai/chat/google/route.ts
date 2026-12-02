import { aiProviderBrokerPolicy } from '@tuturuuu/ai/routing/resolve';
import { createPOST } from '@tuturuuu/ai/chat/google/route';
import { resolveRewiseAiRouteAuth } from './route-auth';

const POST = createPOST({
  brokerPolicy: aiProviderBrokerPolicy,
  resolveProviderBroker: () => null,
  requireWorkspaceId: true,
  resolveAuth: resolveRewiseAiRouteAuth,
  serverAPIKeyFallback: true,
});

export { POST };
