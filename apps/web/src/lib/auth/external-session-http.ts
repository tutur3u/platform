import { verifyAppCoordinationToken } from '@tuturuuu/auth/app-coordination';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { resolveAppCredentialClientIp } from '@tuturuuu/utils/abuse-protection/client-ip';
import { wasIssuedBeforeSecretRotation } from '@tuturuuu/utils/external-app-registry-policy';
import { isRequiredMfaProofAllowed } from '@tuturuuu/utils/required-mfa-app-session';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyExternalAppSecret } from '@/lib/app-coordination/external-apps';
import { APP_TOKEN_REFRESH_SCOPE } from '@/lib/app-coordination/refresh-family';
import {
  admitExternalAppExchange,
  paceExternalAppExchangeFailure,
} from '@/lib/external-apps/exchange-rate-limit';
import {
  consume,
  KEY_PREFIX,
  keyPart,
} from '@/lib/external-apps/rate-limit-core';
import { ownedProfileAvatarPath } from '@/lib/profile-avatar-url';
import { isLinkedByExternalProject } from './external-app-refresh-grant';
import {
  getAuthUserIdentity,
  getExchangeUserProfile,
} from './external-app-exchange-profile';
import {
  readExternalSessionState,
  revokeExternalOriginSession,
} from './external-session-state';

const credentials = z.object({
  appId: z.string().regex(/^[a-z0-9_-]{1,64}$/u),
  appSecret: z.string().min(1).max(200),
  token: z.string().min(1).max(8192),
  workspaceId: z.uuid().optional(),
  includeProfile: z.boolean().optional(),
});

function json(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...(status === 429 ? { 'Retry-After': '60' } : {}),
    },
  });
}

const sessionBuckets = {
  introspect: 'sessionIntrospect',
  revoke: 'sessionRevoke',
  userinfo: 'sessionUserinfo',
} as const;

type Operation = keyof typeof sessionBuckets;

function noStore(response: Response) {
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

function externalProfileAvatar(value: string | null, userId: string) {
  if (!value) return null;
  if (ownedProfileAvatarPath(value, userId)) return value;
  const url = URL.parse(value);
  if (
    url?.origin === 'https://lh3.googleusercontent.com' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    /^\/a(?:cs)?\/[A-Za-z0-9_=-]+$/u.test(url.pathname)
  ) {
    return url.href;
  }
  return null;
}

export async function externalSessionRequest(
  request: NextRequest,
  operation: Operation
) {
  try {
    return await externalSessionResponse(request, operation);
  } catch {
    console.error('External app session request failed', { operation });
    return json({ error: 'Session service unavailable' }, 503);
  }
}

async function externalSessionResponse(
  request: NextRequest,
  operation: Operation
) {
  const startedAt = Date.now();
  const body =
    request.method === 'GET'
      ? {
          appId: request.headers.get('x-app-id'),
          appSecret: request.headers.get('x-app-secret'),
        }
      : await request.json().catch(() => null);
  const parsed = credentials.safeParse(
    operation === 'userinfo'
      ? {
          ...body,
          token: /^Bearer ([^ ]+)$/i.exec(
            request.headers.get('authorization') ?? ''
          )?.[1],
        }
      : body
  );
  if (
    !parsed.success ||
    (operation === 'introspect' && !parsed.data.workspaceId)
  )
    return json({ error: 'Invalid request' }, 400);

  const { appId, appSecret, token, includeProfile, workspaceId } = parsed.data;
  const source = {
    appId,
    appSecret,
    ip: resolveAppCredentialClientIp(request.headers),
  };
  const refusal = await admitExternalAppExchange(source);
  if (refusal) return noStore(refusal);
  const registration = await verifyExternalAppSecret({ appId, appSecret });
  if (!registration.ok) {
    const paced = await paceExternalAppExchangeFailure(source, 'secret');
    return paced
      ? noStore(paced)
      : json({ error: 'Invalid app credentials' }, 401);
  }

  const bucket = sessionBuckets[operation];
  const rate = await consume([
    {
      bucket,
      key: `${KEY_PREFIX}:${bucket}:app:${keyPart(appId)}`,
      failClosed: true,
    },
  ]);
  if (rate) return noStore(rate);

  const verified = verifyAppCoordinationToken(token);
  const claims = verified.ok ? verified.claims : null;
  const invalid = async () => {
    if (operation === 'introspect') return json({ active: false });
    const paced = await paceExternalAppExchangeFailure(source, 'token');
    return paced ? noStore(paced) : json({ error: 'Invalid app session' }, 401);
  };
  if (
    !claims?.origin_session_id ||
    claims.target_app !== appId ||
    wasIssuedBeforeSecretRotation(claims, registration.app.secretIssuedAt) ||
    (operation !== 'revoke' && claims.scopes.includes(APP_TOKEN_REFRESH_SCOPE))
  )
    return invalid();

  const boundWorkspace = claims.workspace_id;
  if (operation === 'introspect' && workspaceId !== boundWorkspace)
    return invalid();

  const admin = await createAdminClient({ noCookie: true });
  if (
    operation !== 'revoke' &&
    boundWorkspace &&
    !registration.app.allowedWorkspaceIds.includes(boundWorkspace) &&
    !(await isLinkedByExternalProject(admin, boundWorkspace, appId))
  )
    return invalid();

  if (operation === 'revoke') {
    const revoked = await revokeExternalOriginSession(
      admin,
      claims.sub,
      claims.origin_session_id
    );
    if (revoked === null) return json({ error: 'Revocation unavailable' }, 503);
    console.info('External app logout', { appId, userId: claims.sub, revoked });
    return json({ revoked: true });
  }

  const wantsProfile = operation === 'userinfo' || includeProfile;
  if (
    wantsProfile &&
    !['profile', 'email'].every(
      (scope) =>
        claims.scopes.includes(scope) &&
        registration.app.allowedScopes.includes(scope)
    )
  )
    return json({ error: 'Profile and email scopes required' }, 403);

  const state = await readExternalSessionState(
    admin,
    claims.sub,
    claims.origin_session_id,
    boundWorkspace
  );
  if (!state.ok) return json({ error: 'Session check unavailable' }, 503);
  if (
    !state.session ||
    (boundWorkspace && !state.session.role) ||
    !(await isRequiredMfaProofAllowed(claims.sub, claims.mfa ?? null))
  )
    return invalid();

  const authentication = claims.authentication ?? null;
  const userId = claims.sub;
  let profile: object | undefined;
  if (wantsProfile) {
    const authIdentity = await getAuthUserIdentity({
      sbAdmin: admin,
      userId,
      sessionData: null,
    });
    const user = await getExchangeUserProfile({
      sbAdmin: admin,
      authIdentity,
      userId,
    });
    profile = {
      userId,
      displayName: user.displayName,
      avatarUrl: externalProfileAvatar(user.avatarUrl, userId),
      email: authIdentity.email,
      emailVerified: Boolean(authIdentity.email),
      authentication,
    };
    console.info('External app read own profile', { appId, userId });
  }
  const expiresAt = Math.min(
    startedAt + 60_000,
    claims.exp * 1000,
    state.session.sessionExpiresAt
      ? Date.parse(state.session.sessionExpiresAt)
      : Infinity
  );
  if (expiresAt <= Date.now()) return invalid();
  if (operation === 'userinfo') return json(profile ?? {});
  return json({
    active: true,
    authentication,
    expiresAt: new Date(expiresAt).toISOString(),
    role: state.session.role,
    roleIds: state.session.roleIds,
    userId,
    workspaceId: boundWorkspace,
    ...(profile ? { profile } : {}),
  });
}
