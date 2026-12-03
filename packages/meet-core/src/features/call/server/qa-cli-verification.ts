import 'server-only';
import { readBoundedBody } from '@tuturuuu/utils/bounded-body';
import {
  createMeetQaServiceAuthorization,
  isMeetQaCliToken,
  MEET_QA_OPERATOR_VERIFY_PATH,
  meetQaOperatorIdentity,
} from '@tuturuuu/utils/meet-qa-operator-contract';
import { resolveTuturuuuWebAppUrl } from '@tuturuuu/utils/next-config';

const MAX_IDENTITY_BYTES = 4096;
const WEB_VERIFY_TIMEOUT_MS = 8000;

export async function verifyMeetQaCliOperator(
  token: string,
  signal: AbortSignal
) {
  if (!isMeetQaCliToken(token)) return { kind: 'invalid' } as const;
  const secret = process.env.MEET_REALTIME_TOKEN_SECRET?.trim();
  if (!secret) return { kind: 'unavailable' } as const;

  try {
    const destination = new URL(
      MEET_QA_OPERATOR_VERIFY_PATH,
      resolveTuturuuuWebAppUrl()
    );
    if (
      process.env.NODE_ENV === 'production' &&
      destination.protocol !== 'https:'
    ) {
      return { kind: 'unavailable' } as const;
    }
    const response = await fetch(destination, {
      method: 'POST',
      headers: {
        authorization: createMeetQaServiceAuthorization(
          token,
          secret,
          Date.now()
        ),
        'content-type': 'text/plain',
      },
      body: token,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(WEB_VERIFY_TIMEOUT_MS),
      ]),
    });
    const opaqueRedirect = String(response.type) === 'opaqueredirect';
    if (opaqueRedirect || response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      return {
        kind:
          !opaqueRedirect && response.status === 401
            ? 'invalid'
            : 'unavailable',
      } as const;
    }
    const body = await readBoundedBody(response, MAX_IDENTITY_BYTES);
    if (body.kind !== 'ok') return { kind: 'unavailable' } as const;
    const identity = meetQaOperatorIdentity.safeParse(JSON.parse(body.text));
    if (!identity.success) return { kind: 'unavailable' } as const;
    return { kind: 'verified', identity: identity.data } as const;
  } catch {
    return { kind: 'unavailable' } as const;
  }
}
