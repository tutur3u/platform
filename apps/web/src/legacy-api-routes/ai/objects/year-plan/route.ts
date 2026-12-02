import { withWebAiProviderPolicy } from '@/lib/web-identity-abuse-guard';
import { POST as handler } from '@tuturuuu/ai/object/year-plan/route';

export const POST = withWebAiProviderPolicy(handler);
