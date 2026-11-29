import { createRefreshPOST } from '@tuturuuu/auth/cross-app/server';
import { TTR_URL } from '@/constants/common';

export const POST = createRefreshPOST('docs-app', {
  verificationBaseUrl: TTR_URL,
});
