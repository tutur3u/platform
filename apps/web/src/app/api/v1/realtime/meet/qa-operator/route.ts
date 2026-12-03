import { verifyCliAccessToken } from '@tuturuuu/auth/cli-session';
import { resolveMeetQaOperatorIdentity } from '@tuturuuu/meet-core/features/call/server/qa-guest-operator';
import { selectAbuseGuard } from '@tuturuuu/utils/abuse-guard/select';
import { readBoundedBody } from '@tuturuuu/utils/bounded-body';
import {
  isMeetQaCliToken,
  MEET_QA_CLI_TOKEN_MAX_BYTES,
  meetQaCliDigest,
  verifyMeetQaServiceAuthorization,
} from '@tuturuuu/utils/meet-qa-operator-contract';
import { resolveRequiredMfaAppSessionAuthority } from '@tuturuuu/utils/required-mfa-app-session';
import { isCliSessionId } from '@/lib/cli-sessions/remote-token';
import { supabaseCliSessionStore } from '@/lib/cli-sessions/store';
import { configureWebIdentityAbuseGuard } from '@/lib/web-identity-abuse-guard';

const headers = { 'Cache-Control': 'no-store' };

function methodNotAllowed() {
  return new Response(null, {
    status: 405,
    headers: { ...headers, Allow: 'POST' },
  });
}

export {
  methodNotAllowed as DELETE,
  methodNotAllowed as GET,
  methodNotAllowed as HEAD,
  methodNotAllowed as OPTIONS,
  methodNotAllowed as PATCH,
  methodNotAllowed as PUT,
};

async function verifyOperator(request: Request, expectedDigest: string) {
  configureWebIdentityAbuseGuard();
  const guard = selectAbuseGuard('ratelimit');
  if (guard.kind !== 'durable-object')
    return new Response(null, { status: 503, headers });
  const quota = await guard.client.hitWindows([
    {
      partition: 'meet-qa-operator:service',
      windows: [
        { key: 'requests', algo: 'sliding', limit: 30, windowMs: 60_000 },
      ],
    },
  ]);
  if (!quota.ok) return new Response(null, { status: 429, headers });

  const body = await readBoundedBody(request, MEET_QA_CLI_TOKEN_MAX_BYTES);
  if (
    body.kind !== 'ok' ||
    meetQaCliDigest(body.text) !== expectedDigest ||
    !isMeetQaCliToken(body.text)
  ) {
    return new Response(null, { status: 401, headers });
  }
  const verified = verifyCliAccessToken(body.text);
  if (
    !verified.ok ||
    verified.claims.origin_app !== 'cli' ||
    !isCliSessionId(verified.claims.cli_session_id) ||
    !isCliSessionId(verified.claims.sub)
  ) {
    return new Response(null, { status: 401, headers });
  }
  const { claims } = verified;
  const session = await supabaseCliSessionStore.list({
    actorSessionId: verified.claims.cli_session_id,
    userId: claims.sub,
  });
  if (session.status !== 'ok')
    return new Response(null, { status: 401, headers });

  const access = await resolveMeetQaOperatorIdentity(claims.sub);
  if (!access.ok) {
    const status = access.response.status === 503 ? 503 : 401;
    return new Response(null, { status, headers });
  }
  const assurance = await resolveRequiredMfaAppSessionAuthority(claims);
  if (assurance.status !== 'allowed')
    return new Response(null, { status: 401, headers });

  return Response.json(
    {
      userId: access.operator.id,
      email: access.operator.email,
      isStaff: true,
      qaOperator: true,
      scopes: claims.scopes,
    },
    { headers }
  );
}

export async function POST(request: Request) {
  if (request.method !== 'POST') return methodNotAllowed();
  const secret = process.env.MEET_REALTIME_TOKEN_SECRET?.trim();
  if (!secret) return new Response(null, { status: 503, headers });
  const digest = verifyMeetQaServiceAuthorization(
    request.headers.get('authorization'),
    secret,
    Date.now()
  );
  if (!digest) return new Response(null, { status: 401, headers });
  try {
    return await verifyOperator(request, digest);
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
