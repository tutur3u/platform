// Mirrors apps/mobile/lib/features/auth/required_mfa_policy.dart and the
// the copies in both EASY parent apps. Keep them in step.
import type { Session } from '@supabase/auth-js';
import { isRecord, type JsonRecord } from '../logic/shared/json';
import { decodeClaims } from './jwt';

type PolicySession = Pick<Session, 'access_token'> & {
  user: Pick<Session['user'], 'app_metadata'>;
};

const POLICY_KEY = 'tuturuuu_required_mfa';
const factorMethods = new Set([
  'totp',
  'mfa/phone',
  'mfa/webauthn',
  'mfa/recovery_code',
]);
const primaryMethods = new Set([
  'password',
  'otp',
  'oauth',
  'sso/saml',
  'sso',
  'magiclink',
  'recovery',
  'invite',
  'passkey',
  'web3',
  'email/signup',
  'phone/signup',
]);

const isBoundary = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Whether the token proves one of `methods` was used after `boundary`. */
function provedAfter(
  amr: unknown,
  methods: ReadonlySet<string>,
  boundary: number
): boolean {
  if (!Array.isArray(amr)) return false;
  const now = nowSeconds();
  return amr.some(
    (entry) =>
      isRecord(entry) &&
      typeof entry.method === 'string' &&
      methods.has(entry.method) &&
      isBoundary(entry.timestamp) &&
      entry.timestamp > boundary &&
      entry.timestamp <= now
  );
}

/** Routing hint only. API and database enforcement use fresh server policy. */
export function requiresAccountMfa(session: PolicySession): boolean {
  const metadata: Record<string, unknown> = session.user.app_metadata ?? {};
  if (!(POLICY_KEY in metadata)) return false;
  const policy = metadata[POLICY_KEY];
  if (!isRecord(policy)) return true;
  if (policy.required === false) return false;
  if (
    ('recoveryInProgress' in policy && policy.recoveryInProgress !== false) ||
    requiresFreshPrimaryForMfa(session)
  ) {
    return true;
  }
  const boundary = policy.verifiedAfter;
  if (policy.required !== true || !isBoundary(boundary)) return true;
  const claims = decodeClaims(session.access_token);
  if (
    !claims ||
    !Number.isInteger(claims.exp) ||
    (claims.exp as number) <= nowSeconds() ||
    claims.aal !== 'aal2' ||
    typeof claims.session_id !== 'string'
  ) {
    return true;
  }
  return !provedAfter(claims.amr, factorMethods, boundary);
}

/** Recovery must not reuse a primary session created before the reset. */
export function requiresFreshPrimaryForMfa(session: PolicySession): boolean {
  const policy = session.user.app_metadata?.[POLICY_KEY];
  if (
    !isRecord(policy) ||
    policy.required === false ||
    !('primaryVerifiedAfter' in policy)
  ) {
    return false;
  }
  const boundary = policy.primaryVerifiedAfter;
  if (!isBoundary(boundary)) return true;
  const claims = decodeClaims(session.access_token);
  return !claims || !provedAfter(claims.amr, primaryMethods, boundary);
}
