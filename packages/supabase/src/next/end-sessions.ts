import { z } from 'zod';
import { checkEnvVariables } from './common';
import { readAccessTokenSession } from './ended-sessions';

export type SessionTokens = { access_token: string; refresh_token: string };

const TIME_LIMIT_MS = 4000;

/** The provider's own words for a session that no longer exists. */
const ENDED_CODES = new Set([
  'refresh_token_not_found',
  'session_expired',
  'session_not_found',
  'user_not_found',
]);
const errorSchema = z.object({
  code: z.unknown().optional(),
  error_code: z.unknown().optional(),
});
const renewedSchema = z.object({ access_token: z.string().min(1) });

/**
 * Ends each session at the provider, and only that session: the user stays
 * signed in on other devices. Returns whether the provider confirmed all of
 * them. Never throws, because the visitor is signed out here either way.
 */
export async function endSessions(
  sessions: readonly SessionTokens[],
  transport: typeof globalThis.fetch = globalThis.fetch
): Promise<boolean> {
  const distinct = new Map<string, SessionTokens>();
  for (const session of sessions) {
    const id = readAccessTokenSession(session.access_token)?.id;
    // The first copy of a session wins: callers pass the newest tokens first.
    const key = id ?? session.refresh_token;
    if (!distinct.has(key)) distinct.set(key, session);
  }
  const results = await Promise.all(
    [...distinct.values()].map((session) =>
      endSession(session, transport).catch(() => false)
    )
  );
  return results.every(Boolean);
}

async function endSession(
  { access_token, refresh_token }: SessionTokens,
  transport: typeof globalThis.fetch
) {
  const { url, key } = checkEnvVariables({ useSecretKey: false });
  // One limit for all steps, inside the time a page waits for a sign-out.
  const signal = AbortSignal.timeout(TIME_LIMIT_MS);
  const post = async (path: string, body?: object, accessToken?: string) => {
    const response = await transport(new URL(`/auth/v1/${path}`, url), {
      method: 'POST',
      redirect: 'manual',
      signal,
      headers: {
        apikey: key,
        'Content-Type': 'application/json',
        'X-Supabase-Api-Version': '2024-01-01',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const answer: unknown = await response.json().catch(() => null);
    const error = errorSchema.safeParse(answer).data;
    return {
      answer,
      // Any other refusal, such as an expired token, says nothing about the
      // session itself.
      ended:
        !response.ok &&
        [error?.code, error?.error_code].some((code) =>
          ENDED_CODES.has(String(code))
        ),
      ok: response.ok,
    };
  };
  const logout = async (accessToken: string) => {
    const { ended, ok } = await post(
      'logout?scope=local',
      undefined,
      accessToken
    );
    return ok || ended;
  };

  if (await logout(access_token)) return true;
  // An access token lasts an hour, so a saved one has usually expired.
  const renewed = await post('token?grant_type=refresh_token', {
    refresh_token,
  });
  if (renewed.ended) return true;
  const tokens = renewed.ok ? renewedSchema.safeParse(renewed.answer) : null;
  return tokens?.success ? logout(tokens.data.access_token) : false;
}
