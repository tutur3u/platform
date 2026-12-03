import { afterEach, expect, it, vi } from 'vitest';
import {
  relayAttemptDigest,
  relayPreparationSchema,
  relayProofHeader,
  signRelayProof,
  verifyRelayProof,
} from './dashboard-relay-protocol';
import { createDashboardLiveRelay } from './dashboard-relay';

const origin = 'http://localhost:3000';
const key = 'qa-relay-fixture-secret-at-least-32-characters';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function relay() {
  vi.stubEnv('GOOGLE_LIVE_MODEL', 'gemini-4-live');
  vi.stubEnv('WEB_LIVE_QA_RELAY_URL', 'http://127.0.0.1:8799');
  vi.stubEnv('WEB_LIVE_QA_RELAY_KEY', key);
  const gateway = createDashboardLiveRelay({
    actorId: crypto.randomUUID(),
    browserOrigin: origin,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    mintId: crypto.randomUUID(),
  });
  if (!gateway) throw new Error('Missing local QA relay');
  return gateway;
}

it.each([
  'forged',
  'different token',
  'different ticket',
  'matching evidence',
  'empty failure',
])('only accepts setup evidence for this exact mint (%s)', async (scenario) => {
  const gateway = relay();
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe('http://127.0.0.1:8799');
    const request = relayPreparationSchema.parse(JSON.parse(String(init.body)));
    expect(
      await verifyRelayProof(
        key,
        'request',
        String(init.body),
        new Headers(init.headers).get(relayProofHeader)
      )
    ).toBe(true);
    const attempt = await relayAttemptDigest(
      scenario === 'different token'
        ? { ...request, token: 'auth_tokens/other-credential' }
        : request
    );
    const body = JSON.stringify(
      scenario === 'different ticket'
        ? {
            status: 'ready',
            attempt,
            token: `${crypto.randomUUID()}.${crypto.randomUUID()}`,
          }
        : {
            status:
              scenario === 'empty failure' ? 'empty_failure' : 'model_denied',
            attempt,
          }
    );
    const proof =
      scenario === 'forged'
        ? 'invalid'
        : await signRelayProof(key, 'outcome', body);
    return new Response(body, { headers: { [relayProofHeader]: proof } });
  });
  expect(
    await gateway.prepare({
      model: 'gemini-4-live',
      token: 'auth_tokens/test',
    })
  ).toMatchObject({
    status:
      scenario === 'matching evidence'
        ? 'model_denied'
        : scenario === 'empty failure'
          ? 'empty_failure'
          : 'failed',
  });
});
