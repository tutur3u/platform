import { aiProviderKeysRoute } from '@/lib/ai-provider-keys/http';

export const GET = aiProviderKeysRoute('list');
export const PUT = aiProviderKeysRoute('save');
