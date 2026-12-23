import type { AppSessionTargetApp } from '@tuturuuu/auth/app-session';
import { getSupabaseSessionUser } from '@tuturuuu/auth/supabase-session-user';
import type { SignedInLoaderTiming } from '@tuturuuu/utils/signed-in-loader-timing';
import { headers } from 'next/headers';
import {
  deferSatelliteCurrentUserFromRequest,
  getSatelliteAppSessionFromRequest,
  getSatelliteAppSessionUserFromRequest,
  getSatelliteConfirmedSessionEmailFromRequest,
  getSatelliteCurrentUserFromRequest,
  readSatelliteCurrentUserFromRequest,
} from './auth-request';

export {
  isRefreshRequested,
  type SatelliteCurrentUserRead,
  satelliteUserForActor,
} from './auth-request';

export async function getSatelliteSupabaseSessionUser() {
  return getSupabaseSessionUser();
}

async function requestOptions(targetApp?: AppSessionTargetApp) {
  return {
    request: { headers: await headers() },
    // The Admin mount uses Infrastructure's existing session audience.
    targetApp: targetApp === 'admin' ? 'infra' : targetApp,
    getSupabaseSessionUser: getSatelliteSupabaseSessionUser,
  };
}

export async function getSatelliteAppSession(targetApp?: AppSessionTargetApp) {
  return getSatelliteAppSessionFromRequest(await requestOptions(targetApp));
}

export async function getSatelliteAppSessionUser(
  targetApp?: AppSessionTargetApp
) {
  return getSatelliteAppSessionUserFromRequest(await requestOptions(targetApp));
}

/** The session's confirmed Auth email; never a profile field. */
export async function getSatelliteConfirmedSessionEmail(
  targetApp?: AppSessionTargetApp
) {
  return getSatelliteConfirmedSessionEmailFromRequest(
    await requestOptions(targetApp)
  );
}

export async function getSatelliteCurrentUser(
  targetApp?: AppSessionTargetApp,
  timing?: SignedInLoaderTiming
) {
  return getSatelliteCurrentUserFromRequest({
    ...(await requestOptions(targetApp)),
    timing,
  });
}

/** The current user plus whether it came from the central profile read. */
export async function readSatelliteCurrentUser(
  targetApp?: AppSessionTargetApp,
  timing?: SignedInLoaderTiming
) {
  return readSatelliteCurrentUserFromRequest({
    ...(await requestOptions(targetApp)),
    timing,
  });
}

/** The current user for a page that is sent before the profile arrives. */
export async function deferSatelliteCurrentUser(
  targetApp?: AppSessionTargetApp,
  timing?: SignedInLoaderTiming
) {
  return deferSatelliteCurrentUserFromRequest({
    ...(await requestOptions(targetApp)),
    timing,
  });
}
