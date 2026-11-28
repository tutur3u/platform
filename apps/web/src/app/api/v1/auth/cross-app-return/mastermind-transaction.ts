import {
  MASTERMIND_LOGIN_TRANSACTION_PARAM,
  type verifyMastermindLoginTransaction,
} from '@tuturuuu/auth/app-redeem-proof';
import { getUpstashRestRedisClient } from '@tuturuuu/utils/upstash-rest';

export async function claimMastermindTransaction(
  transaction: NonNullable<ReturnType<typeof verifyMastermindLoginTransaction>>
) {
  const ttl = transaction.expiresAt - Math.floor(Date.now() / 1000);
  if (ttl <= 0) return false;
  const redis = await getUpstashRestRedisClient({ family: 'replay' });
  if (!redis) throw new Error('Replay protection unavailable');
  return (
    (await redis.set(
      `mastermind:login:used:${transaction.codeChallenge}`,
      '1',
      { ex: ttl, nx: true }
    )) === 'OK'
  );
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
