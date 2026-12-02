import { withWebAiProviderPolicy } from '@/lib/web-identity-abuse-guard';
import { createPATCH } from '@tuturuuu/ai/chat/google/summary/route';

// Unified summary endpoint — generates a chat summary.
const handler = createPATCH();

export const PATCH = withWebAiProviderPolicy(handler);
