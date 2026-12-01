import {
  MASTERMIND_LOGIN_TRANSACTION_PARAM,
  type verifyMastermindLoginTransaction,
} from '@tuturuuu/auth/app-redeem-proof';
import { AbuseGuardUnavailableError } from '@tuturuuu/utils/abuse-guard/client';
import { guardSourceBucket } from '@tuturuuu/utils/abuse-guard/source';
import { getUpstashRestRedisClient } from '@tuturuuu/utils/upstash-rest';
import { configureWebIdentityAbuseGuard } from '@/lib/web-identity-abuse-guard';

export async function claimMastermindTransaction(
  transaction: NonNullable<ReturnType<typeof verifyMastermindLoginTransaction>>,
  fairness: { principal: string; sourceIp?: string | null }
) {
  const ttl = transaction.expiresAt - Math.floor(Date.now() / 1000);
  if (ttl <= 0) return false;
  const principal = fairness.principal.trim();
  if (!principal) throw new Error('Replay protection unavailable');
  configureWebIdentityAbuseGuard();
  const redis = await getUpstashRestRedisClient({
    family: 'replay',
    fairness: {
      principal,
      source: guardSourceBucket(fairness.sourceIp),
    },
  });
  if (!redis) throw new Error('Replay protection unavailable');
  try {
    return (
      (await redis.set(
        `mastermind:login:used:${transaction.codeChallenge}`,
        '1',
        { ex: ttl, nx: true }
      )) === 'OK'
    );
  } catch (error) {
    console.error(
      '[mastermind-transaction] replay store unavailable',
      error instanceof AbuseGuardUnavailableError ? error.code : 'unknown'
    );
    throw error;
  }
}

export function hasMastermindTransactionParam(returnUrl: string) {
  try {
    return new URL(returnUrl).searchParams.has(
      MASTERMIND_LOGIN_TRANSACTION_PARAM
    );
  } catch {
    return true;
  }
}
