import { getAppSessionClaimsFromRequest } from '@tuturuuu/auth/app-session';
import { checkCsrf } from '@tuturuuu/auth/csrf';
import { resolveSatelliteRequestActor } from '@tuturuuu/satellite/workspace-access';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { bindCurrentMfaFactor } from '@tuturuuu/utils/required-mfa-lineage';
import {
  mfaProofFromVerifiedClaims,
  readRequiredMfaPolicy,
  satisfiesRequiredMfaPolicy,
} from '@tuturuuu/utils/required-mfa-policy';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { isFreshMfaProof } from '@/lib/auth/mfa-proof-age';

export function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  });
}

export async function authorize(request: Request, write: boolean) {
  if (process.env.ADMIN_AI_PROVIDERS_ENABLED !== 'true')
    return reply({ error: 'unavailable' }, 404);
  if (write) {
    const url = new URL(request.url);
    const verdict = checkCsrf({
      allowedOrigins: [url.origin, 'https://infrastructure.tuturuuu.com'],
      trustedSameSiteOrigins: ['https://infrastructure.tuturuuu.com'],
      requireOriginWithoutSessionCookie: true,
      bearerRequiresNoSessionCookie: true,
      headers: request.headers,
      method: request.method,
      pathname: url.pathname,
    });
    if (!verdict.ok) return reply({ error: 'forbidden' }, 403);
  }
  const actor = await resolveSatelliteRequestActor(request, 'infra');
  if (!actor) return reply({ error: 'unauthorized' }, 401);
  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin.auth.admin.getUserById(actor.user.id);
  if (error) return reply({ error: 'unavailable' }, 503);
  const user = data.user;
  if (
    !user ||
    user.id !== actor.user.id ||
    !isVerifiedTuturuuuStaffSession(user) ||
    (user.banned_until && !(Date.parse(user.banned_until) <= Date.now()))
  )
    return reply({ error: 'forbidden' }, 403);
  const permissions = await getPermissions({ user, wsId: ROOT_WORKSPACE_ID });
  if (
    permissions?.membershipType !== 'MEMBER' ||
    !permissions.containsPermission(
      write ? 'manage_workspace_secrets' : 'view_infrastructure'
    )
  )
    return reply({ error: 'forbidden' }, 403);
  const policy = readRequiredMfaPolicy(user.app_metadata);
  if (write || policy.required) {
    const now = Math.floor(Date.now() / 1000);
    const session = getAppSessionClaimsFromRequest(request, {
      targetApp: 'infra',
    });
    let proof = session?.sub === user.id ? session.mfa : null;
    if (!session) {
      const claims = await (await createClient(request)).auth.getClaims();
      if (!claims.error && claims.data?.claims.sub === user.id)
        proof = mfaProofFromVerifiedClaims(claims.data.claims, now);
    }
    if (
      !proof ||
      !satisfiesRequiredMfaPolicy({ ...policy, required: true }, proof, now) ||
      (write && !isFreshMfaProof(proof, 600, now)) ||
      !(await bindCurrentMfaFactor(
        admin,
        user.id,
        proof,
        !session || !policy.required
      ))
    )
      return reply({ error: 'assurance_required' }, 403);
  }
  return user.id;
}
