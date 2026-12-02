import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import {
  asQaLoopbackOrigin,
  dashboardRelayPath,
  dashboardRelayPreparePath,
  relayAttemptDigest,
  relayOutcomeSchema,
  relayPreparationSchema,
  relayProofHeader,
  relaySetupTimeoutMs,
  signRelayProof,
  verifyRelayProof,
} from './dashboard-relay-protocol';
import type { PrepareDashboardLiveRelay } from './dashboard-token';
import { PREFERRED_FLASH_LIVE_MODEL } from './models';

export function createDashboardLiveRelay({
  actorId,
  browserOrigin,
  mintId,
  expiresAt,
}: {
  actorId: string;
  browserOrigin: string;
  mintId: string;
  expiresAt: string;
}) {
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.GOOGLE_LIVE_MODEL !== PREFERRED_FLASH_LIVE_MODEL
  )
    return;
  const relayOrigin = asQaLoopbackOrigin(
    process.env.WEB_LIVE_QA_RELAY_URL ?? ''
  );
  const origin = asQaLoopbackOrigin(browserOrigin);
  const key = process.env.WEB_LIVE_QA_RELAY_KEY ?? '';
  if (!origin || !relayOrigin || key.length < 32) return;

  const prepare: PrepareDashboardLiveRelay = async ({ model, token }) => {
    const request = relayPreparationSchema.parse({
      actorId,
      mintId,
      origin,
      model,
      token,
      expiresAt: Date.parse(expiresAt),
      proofExpiresAt: Date.now() + relaySetupTimeoutMs + 2_000,
    });
    const body = JSON.stringify(request);
    const signal = AbortSignal.timeout(relaySetupTimeoutMs + 2_000);
    const response = await fetch(
      new URL(dashboardRelayPreparePath, relayOrigin),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [relayProofHeader]: await signRelayProof(key, 'request', body),
        },
        body,
        cache: 'no-store',
        redirect: 'error',
        signal,
      }
    );
    if (!response.ok) {
      await response.body?.cancel();
      return { status: 'failed' };
    }
    const bytes = await readBoundedResponseBytes({
      response,
      maxBytes: 2048,
      signal,
    });
    if (!bytes) return { status: 'failed' };
    const received = new TextDecoder().decode(bytes);
    if (
      !(await verifyRelayProof(
        key,
        'outcome',
        received,
        response.headers.get(relayProofHeader)
      ))
    )
      return { status: 'failed' };
    const result = relayOutcomeSchema.safeParse(JSON.parse(received));
    if (
      !result.success ||
      result.data.attempt !== (await relayAttemptDigest(request)) ||
      (result.data.status === 'ready' &&
        !result.data.token.startsWith(`${request.mintId}.`))
    )
      return { status: 'failed' };
    return result.data;
  };

  return { baseUrl: `${relayOrigin}${dashboardRelayPath}`, prepare };
}
