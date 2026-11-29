import 'server-only';

import {
  APP_SESSION_COOKIE_NAME,
  WEB_APP_SESSION_COOKIE_NAME,
} from '@tuturuuu/auth/app-session';

import { getMeetGuestCallAccess } from '@tuturuuu/meet-core/features/call/lib/guest-access';
import { MEET_GUEST_COOKIE } from '@tuturuuu/meet-core/features/call/lib/guest-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  extractIPFromHeaders,
  isIPBlocked,
} from '@tuturuuu/utils/abuse-protection';
import { hasAuthenticatedApiSession } from '@tuturuuu/utils/api-proxy-guard';
import type { NextRequest } from 'next/server';
import { checkRateLimit } from '@/lib/rate-limit';
import { checkUpskiiMeetCsrf } from '@/lib/security/csrf';
import { jsonNoStore } from './access';
import {
  readUpskiiNativeRequest,
  upskiiNativeError,
} from './native-meet-request';
import {
  runUpskiiNative,
  upskiiLiveEnabled,
  upskiiNativeConfig,
} from './native-meet';

/** Signed-in session markers always take the account route. */
export function hasUpskiiLiveGuestCookie(request: NextRequest) {
  return (
    upskiiLiveEnabled() &&
    Boolean(request.cookies.get(MEET_GUEST_COOKIE)?.value) &&
    !hasAuthenticatedApiSession(request) &&
    !request.cookies.has(APP_SESSION_COOKIE_NAME) &&
    !request.cookies.has(WEB_APP_SESSION_COOKIE_NAME)
  );
}

export async function runUpskiiLiveGuestRequest(request: NextRequest) {
  const config = upskiiNativeConfig();
  if (!config) return jsonNoStore({ code: 'NOT_AVAILABLE' }, { status: 404 });
  if (!checkUpskiiMeetCsrf(request).ok)
    return jsonNoStore({ code: 'CSRF_REJECTED' }, { status: 403 });
  const ip = extractIPFromHeaders(request.headers);
  const [blocked, limit] = await Promise.all([
    isIPBlocked(ip, { route: request.nextUrl.pathname, source: 'api-auth' }),
    checkRateLimit(`upskii:meet:guest:${ip}`, {
      windowMs: 60_000,
      maxRequests: 120,
    }),
  ]);
  if (blocked)
    return jsonNoStore({ code: 'UPSKII_UNAVAILABLE' }, { status: 403 });
  if (!('allowed' in limit)) {
    limit.headers.set('Cache-Control', 'private, no-store');
    return limit;
  }

  const parsed = await readUpskiiNativeRequest(request);
  if (!parsed?.success || !parsed.data.guest || !parsed.data.live)
    return jsonNoStore({ code: 'INVALID_REQUEST' }, { status: 400 });
  const { meetingId, operation, presentationKey, live } = parsed.data;
  if (
    operation.action !== 'state' &&
    operation.action !== 'start' &&
    operation.action !== 'submit'
  )
    return jsonNoStore({ code: 'UPSKII_UNAVAILABLE' }, { status: 403 });

  const recheckGuest = () =>
    getMeetGuestCallAccess(
      meetingId,
      request.cookies.get(MEET_GUEST_COOKIE)?.value,
      request.headers
    );
  try {
    const access = await recheckGuest();
    if (!access)
      return jsonNoStore({ code: 'UPSKII_UNAVAILABLE' }, { status: 403 });
    return jsonNoStore(
      await runUpskiiNative({
        access,
        admin: await createAdminClient({ noCookie: true }),
        operation,
        presentationKey,
        live,
        recheckGuest,
        ...config,
        signal: request.signal,
      })
    );
  } catch (error) {
    return upskiiNativeError(error);
  }
}
