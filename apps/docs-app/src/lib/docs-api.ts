import 'server-only';

import { withForwardedInternalApiAuth } from '@tuturuuu/internal-api/client';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { headers } from '@tuturuuu/start-bridge/next/headers';
import { notFound } from '@tuturuuu/start-bridge/next/navigation';
import { cache } from 'react';
import { TTR_URL } from '@/constants/common';

export const requireDocsSession = cache(async () => {
  const user = await getSatelliteAppSessionUser('docs-app');
  if (!user?.id) notFound();
  return user;
});

export async function docsApiOptions() {
  return withForwardedInternalApiAuth(await headers(), {
    baseUrl: TTR_URL,
    fetch: (input, init) => fetch(input, { ...init, redirect: 'manual' }),
  });
}
