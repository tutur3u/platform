import { aiProviderKeysRoute } from '@/lib/ai-provider-keys/http';

export const PATCH = aiProviderKeysRoute('settings');
export const DELETE = aiProviderKeysRoute('revoke');
