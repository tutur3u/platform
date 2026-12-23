import { Data } from '@tuturuuu/utils/effect';
import { z } from 'zod';
import {
  identitySchema,
  MFA_MAX_AGE_SECONDS,
  type ValidatedRequest,
} from '../contracts';

export class SsoError extends Data.TaggedError('SsoError')<{
  code:
    | 'unavailable'
    | 'forbidden'
    | 'mfa_required'
    | 'expired'
    | 'disabled'
    | 'session_changed'
    | 'name_required'
    | 'email_review_required';
}> {}

export interface IssuancePolicy {
  clientId: string;
  workspaceId: string;
  revision: number;
  domains: string[];
  member: boolean;
  assigned: boolean;
  /** The current confirmed email is the one approved for this person. */
  emailApproved: boolean;
  keyId: string;
  keyRevision: number;
  kid: string;
}

export const principalSchema = z.object({
  userId: z.uuid(),
  sessionId: z.string().min(1),
  email: z.email().max(254),
  // Null when the person has not supplied the name; it is never invented.
  firstName: identitySchema.shape.firstName.nullable(),
  lastName: identitySchema.shape.lastName.nullable(),
  emailConfirmed: z.boolean(),
  accountAllowed: z.boolean(),
  factorCurrent: z.boolean(),
  primaryAt: z.number().int().nonnegative(),
  mfaAt: z.number().int().nonnegative(),
});
export type IssuancePrincipal = z.infer<typeof principalSchema>;

export function authorizeIdentity(input: {
  policy: IssuancePolicy;
  principal: IssuancePrincipal;
  request: ValidatedRequest;
  now: Date;
}) {
  const { policy, principal: p, request, now } = input;
  if (
    !policy.member ||
    !policy.assigned ||
    !p.accountAllowed ||
    !p.emailConfirmed ||
    !policy.domains.includes(
      p.email.slice(p.email.lastIndexOf('@') + 1).toLowerCase()
    )
  ) {
    throw new SsoError({ code: 'forbidden' });
  }
  const seconds = now.getTime() / 1000;
  // An authenticator check counts within its own session: the caller sets
  // factorCurrent only while that session is live at aal2 and bound to a factor
  // that still exists. A long session needs a new check after the maximum age.
  if (
    !p.factorCurrent ||
    p.mfaAt > seconds ||
    seconds - p.mfaAt > MFA_MAX_AGE_SECONDS ||
    p.primaryAt > p.mfaAt ||
    (request.forceAuthn &&
      Math.min(p.primaryAt, p.mfaAt) * 1000 < Date.parse(request.issueInstant))
  ) {
    throw new SsoError({ code: 'mfa_required' });
  }
  if (!policy.emailApproved)
    throw new SsoError({ code: 'email_review_required' });
  if (p.firstName === null || p.lastName === null)
    throw new SsoError({ code: 'name_required' });
  return {
    email: p.email,
    firstName: p.firstName,
    lastName: p.lastName,
    assurance: {
      method: 'totp-mfa' as const,
      authenticatedAt: new Date(p.primaryAt * 1000).toISOString(),
      mfaVerifiedAt: new Date(p.mfaAt * 1000).toISOString(),
    },
  };
}
