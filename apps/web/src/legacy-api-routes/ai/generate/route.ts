import { withWebAiProviderPolicy } from '@/lib/web-identity-abuse-guard';
import { createPOST } from '@tuturuuu/ai/generate/route';

const handler = createPOST({
  serverAPIKeyFallback: true,
});

export const POST = withWebAiProviderPolicy(handler);
