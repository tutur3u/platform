import {
  createExternalSessionTransferToken,
  verifyExternalSessionTransferToken,
} from '@tuturuuu/auth/app-coordination';
import { z } from 'zod';
import { UPSKII_LIVE_CLASS_CONSENT_SCOPE } from '@/lib/integrations/upskii/constants';

const SESSION_TRANSFER_SCOPE = 'origin-session:transfer';

export function createExternalSessionTransfer(
  userId: string,
  targetApp: string,
  sessionId: unknown,
  challenge: string,
  profileConsent: boolean,
  liveClassConsent = false
) {
  const parsed = z.uuid().safeParse(sessionId);
  if (!parsed.success) return {};
  return {
    externalSessionTransfer: createExternalSessionTransferToken({
      expiresInSeconds: 300,
      originSessionId: parsed.data,
      scopes: [
        SESSION_TRANSFER_SCOPE,
        challenge,
        ...(profileConsent ? ['profile', 'email'] : []),
        ...(liveClassConsent ? [UPSKII_LIVE_CLASS_CONSENT_SCOPE] : []),
      ],
      targetApp,
      userId,
    }).token,
  };
}

export function readExternalSessionTransfer(
  value: unknown,
  userId: string,
  targetApp: string,
  challenge: string
) {
  if (typeof value !== 'string') return undefined;
  const verification = verifyExternalSessionTransferToken(value);
  if (!verification.ok) return undefined;
  const { claims } = verification;
  if (
    claims.sub === userId &&
    claims.target_app === targetApp &&
    claims.scopes[0] === SESSION_TRANSFER_SCOPE &&
    claims.scopes[1] === challenge
  ) {
    return claims;
  }
}
