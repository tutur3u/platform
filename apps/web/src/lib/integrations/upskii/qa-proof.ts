import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  createExternalLinkReadToken,
  verifyExternalLinkReadToken,
} from '@tuturuuu/utils/app-coordination-token';
import { isActiveQaStaffHost } from '@tuturuuu/utils/qa-test-account';
import { UPSKII_APP_ID } from './constants';
import { upskiiApiOrigin } from './content';
import { createExternalAccountLinkStore } from './link-store';
import { getUpskiiQaExpiry, UPSKII_QA_FLEET_EMAIL } from './qa-access';
import {
  type QaProofTuple,
  qaProofTupleSchema,
  UPSKII_QA_PROOF_PATH,
  UPSKII_QA_PROOF_SCOPE,
  validateUpskiiQaProof,
} from './qa-proof-contract';

const TTL_SECONDS = 60;

async function hostExpiry(admin: TypedSupabaseClient, tuple: QaProofTuple) {
  const link = await createExternalAccountLinkStore(admin).findById(
    tuple.linkId
  );
  if (
    !link ||
    link.revoked_at ||
    link.user_id !== tuple.tuturuuuUserId ||
    link.external_subject !== tuple.upskiiUserId ||
    !UPSKII_QA_FLEET_EMAIL.test(link.external_email ?? '')
  )
    return null;

  const { data, error } = await admin.auth.admin.getUserById(
    tuple.tuturuuuUserId
  );
  if (
    error ||
    !data.user ||
    data.user.id !== tuple.tuturuuuUserId ||
    !isActiveQaStaffHost(data.user)
  )
    return null;
  return getUpskiiQaExpiry(admin, data.user);
}

export async function introspectUpskiiQaProof(
  admin: TypedSupabaseClient,
  token: string
) {
  const verified = verifyExternalLinkReadToken(token);
  if (!verified.ok || !verified.claims.scopes.includes(UPSKII_QA_PROOF_SCOPE))
    return null;

  const inactive = { active: false } as const;
  const { exp, iat, scopes, sub, target_app } = verified.claims;
  const values = new Map(
    scopes.map((scope) => {
      const separator = scope.indexOf(':');
      return [scope.slice(0, separator), scope.slice(separator + 1)] as const;
    })
  );
  const tuple = qaProofTupleSchema.safeParse({
    operationId: values.get('operation'),
    classId: values.get('class'),
    tuturuuuUserId: sub,
    upskiiUserId: values.get('teacher'),
    linkId: values.get('link'),
  });
  if (
    !tuple.success ||
    scopes.length !== 5 ||
    target_app !== UPSKII_APP_ID ||
    exp <= iat ||
    exp - iat > TTL_SECONDS
  )
    return inactive;

  const expiry = await hostExpiry(admin, tuple.data);
  if (expiry === null || expiry <= Date.now() || exp * 1000 <= Date.now())
    return inactive;

  return {
    active: true,
    scope: UPSKII_QA_PROOF_SCOPE,
    audience: UPSKII_APP_ID,
    method: 'POST',
    ...tuple.data,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export async function requestUpskiiQaProof(
  admin: TypedSupabaseClient,
  tuple: QaProofTuple
): Promise<number | null> {
  const hostExpiresAt = await hostExpiry(admin, tuple);
  const now = Date.now();
  if (hostExpiresAt === null) return null;
  const ttl = Math.min(TTL_SECONDS, Math.floor((hostExpiresAt - now) / 1000));
  if (ttl < 1) return null;

  const url = new URL(UPSKII_QA_PROOF_PATH, upskiiApiOrigin());
  if (url.protocol !== 'https:') return null;
  const { token, claims } = createExternalLinkReadToken(
    {
      expiresInSeconds: ttl,
      scopes: [
        UPSKII_QA_PROOF_SCOPE,
        `operation:${tuple.operationId}`,
        `class:${tuple.classId}`,
        `teacher:${tuple.upskiiUserId}`,
        `link:${tuple.linkId}`,
      ],
      targetApp: UPSKII_APP_ID,
      userId: tuple.tuturuuuUserId,
    },
    { now: new Date(now) }
  );
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(tuple),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (
    response.status !== 200 ||
    !response.headers
      .get('cache-control')
      ?.split(',')
      .some((directive) => directive.trim().toLowerCase() === 'no-store')
  )
    return null;

  const body: unknown = await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) return null;
    throw error;
  });
  const currentHostExpiry = await hostExpiry(admin, tuple);
  const receivedAt = Date.now();
  if (claims.exp * 1000 <= receivedAt || currentHostExpiry === null)
    return null;
  return validateUpskiiQaProof(
    body,
    tuple,
    Math.min(hostExpiresAt, currentHostExpiry),
    receivedAt
  );
}
