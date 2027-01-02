import 'server-only';

import { withForwardedInternalApiAuth } from '@tuturuuu/internal-api/client';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { headers } from '@tuturuuu/start-bridge/next/headers';
import { notFound } from '@tuturuuu/start-bridge/next/navigation';
import { cache } from 'react';
import { TTR_URL } from '@/constants/common';

/** The Slides app session; pages without one render 404 before any read. */
export const requireSlidesSession = cache(async () => {
  const user = await getSatelliteAppSessionUser('slides');
  if (!user?.id) notFound();
  return user;
});

/** Forwards only the request's auth to the profile's Web origin. */
export async function officeApiOptions() {
  return withForwardedInternalApiAuth(await headers(), {
    baseUrl: TTR_URL,
    fetch: (input, init) => fetch(input, { ...init, redirect: 'manual' }),
  });
}
