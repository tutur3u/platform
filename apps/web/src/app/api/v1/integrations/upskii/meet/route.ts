import { UPSKII_NATIVE_REQUEST_LIMIT } from '@tuturuuu/internal-api/upskii-native';
import { getMeetCallAccessForUser } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { resolveMeetClassRole } from '@tuturuuu/meet-core/features/call/server/class-role';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { NextRequest } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { jsonNoStore } from '@/lib/integrations/upskii/access';
import {
  runUpskiiNative,
  upskiiLiveEnabled,
  upskiiNativeConfig,
} from '@/lib/integrations/upskii/native-meet';
import {
  hasUpskiiLiveGuestCookie,
  runUpskiiLiveGuestRequest,
} from '@/lib/integrations/upskii/native-meet-guest';
import {
  readUpskiiNativeRequest,
  upskiiNativeError,
} from '@/lib/integrations/upskii/native-meet-request';
import { checkUpskiiMeetCsrf } from '@/lib/security/csrf';

const native = withSessionAuth(
  async (request, { user }) => {
    const config = upskiiNativeConfig();
    if (!config) return jsonNoStore({ code: 'NOT_AVAILABLE' }, { status: 404 });

    if (!checkUpskiiMeetCsrf(request).ok)
      return jsonNoStore({ code: 'CSRF_REJECTED' }, { status: 403 });

    const parsed = await readUpskiiNativeRequest(request);
    if (!parsed?.success || parsed.data.guest)
      return jsonNoStore({ code: 'INVALID_REQUEST' }, { status: 400 });
    if (parsed.data.live && !upskiiLiveEnabled())
      return jsonNoStore({ code: 'NOT_AVAILABLE' }, { status: 404 });

    try {
      const { meetingId, operation, presentationKey, live } = parsed.data;
      const access = await getMeetCallAccessForUser(
        meetingId,
        'Participant',
        user
      );
      const role = operation.action.startsWith('live_')
        ? await resolveMeetClassRole(access, { required: true })
        : undefined;
      return jsonNoStore(
        await runUpskiiNative({
          access,
          admin: await createAdminClient({ noCookie: true }),
          operation,
          presentationKey,
          live,
          coHost: role?.coHost,
          ...config,
          signal: request.signal,
        })
      );
    } catch (error) {
      return upskiiNativeError(error);
    }
  },
  {
    allowAppSessionAuth: { targetApp: 'meet' },
    preferSupabaseSessionAuth: true,
    maxPayloadSize: UPSKII_NATIVE_REQUEST_LIMIT,
    rateLimit: { windowMs: 60000, maxRequests: 120 },
  }
);

export function POST(request: NextRequest) {
  return hasUpskiiLiveGuestCookie(request)
    ? runUpskiiLiveGuestRequest(request)
    : native(request);
}
