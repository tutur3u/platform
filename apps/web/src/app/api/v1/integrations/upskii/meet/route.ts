import {
  getMeetCallAccessForUser,
  MeetCallAccessError,
} from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  UPSKII_NATIVE_REQUEST_LIMIT,
  upskiiNativeRequest,
} from '@tuturuuu/internal-api/upskii-native';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { withSessionAuth } from '@/lib/api-auth';
import { jsonNoStore } from '@/lib/integrations/upskii/access';
import {
  runUpskiiNative,
  upskiiNativeConfig,
} from '@/lib/integrations/upskii/native-meet';

const native = withSessionAuth(
  async (request, { user }) => {
    const config = upskiiNativeConfig();
    if (!config) return jsonNoStore({ code: 'NOT_AVAILABLE' }, { status: 404 });

    const origin = request.headers.get('origin');
    const allowedOrigins = [
      'https://tuturuuu.com',
      'https://meet.tuturuuu.com',
      ...(process.env.NODE_ENV === 'development'
        ? [request.nextUrl.origin]
        : []),
    ];
    if (
      !origin ||
      !allowedOrigins.includes(origin) ||
      request.headers.get('sec-fetch-site') === 'cross-site'
    )
      return jsonNoStore({ code: 'CSRF_REJECTED' }, { status: 403 });

    const parsed = await readBoundedResponseBytes({
      response: request,
      maxBytes: UPSKII_NATIVE_REQUEST_LIMIT,
    })
      .then((bytes) =>
        upskiiNativeRequest.safeParse(
          JSON.parse(new TextDecoder().decode(bytes))
        )
      )
      .catch(() => null);
    if (!parsed?.success)
      return jsonNoStore({ code: 'INVALID_REQUEST' }, { status: 400 });

    try {
      const { meetingId, operation, presentationKey } = parsed.data;
      const access = await getMeetCallAccessForUser(
        meetingId,
        'Participant',
        user
      );
      return jsonNoStore(
        await runUpskiiNative({
          access,
          admin: await createAdminClient({ noCookie: true }),
          operation,
          presentationKey,
          ...config,
          signal: request.signal,
        })
      );
    } catch (error) {
      return jsonNoStore(
        { code: 'UPSKII_UNAVAILABLE' },
        {
          status: error instanceof MeetCallAccessError ? error.status : 503,
        }
      );
    }
  },
  {
    allowAppSessionAuth: { targetApp: 'meet' },
    maxPayloadSize: UPSKII_NATIVE_REQUEST_LIMIT,
    rateLimit: { windowMs: 60000, maxRequests: 120 },
  }
);

export const POST = native;
