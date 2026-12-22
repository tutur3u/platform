import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  requestSignature,
  SIGN_PATH,
  type SignInput,
  SignerRefusal,
} from '../signer-client';
import { type Fixture, fixture } from './fixture';

let f: Fixture;
let permitKey: CryptoKey;
beforeAll(async () => {
  f = fixture();
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, false, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  permitKey = pair.privateKey;
});
const fields = (): SignInput => ({
  client: randomUUID(),
  protocol: 'saml',
  transactionId: randomUUID(),
  kid: 'pilot',
  subject: f.identity.pairwiseSubject,
  attributes: {
    email: f.identity.email,
    firstName: f.identity.firstName,
    lastName: f.identity.lastName,
  },
  profile: {
    entityId: f.profile.entityId,
    acsUrl: f.profile.acsUrl,
    nameIdFormat: f.profile.nameIdFormat,
  },
  idp: { entityId: f.idp.entityId, ssoUrl: f.idp.ssoUrl },
  request: {
    id: f.request.id,
    issueInstant: f.request.issueInstant,
    forceAuthn: false,
    relayState: 'opaque-handle',
  },
  assurance: {
    authenticatedAt: f.assurance.authenticatedAt,
    mfaVerifiedAt: f.assurance.mfaVerifiedAt,
  },
  notOnOrAfter: new Date(Date.now() + 110_000).toISOString(),
});
const correlationId = randomUUID();
const signed = (input: SignInput) => ({
  correlationId,
  responseId: '_response',
  assertionId: '_assertion',
  samlResponse: 'c2lnbmVk',
  destination: input.profile.acsUrl,
  relayState: input.request.relayState ?? null,
  expiresAt: input.notOnOrAfter,
});
const call = (
  input: SignInput,
  fetch: (request: Request) => Promise<Response>,
  timeoutMs?: number
) =>
  requestSignature(
    {
      binding: { fetch },
      audience: 'production',
      requestKey: crypto.getRandomValues(new Uint8Array(32)),
      permitKey,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    },
    input,
    Date.now()
  );

describe('signer client', () => {
  it('sends one signed request and returns the matching reply', async () => {
    const input = fields();
    const fetch = vi.fn(async (_request: Request) =>
      Response.json(signed(input))
    );
    const result = await call(input, fetch);
    expect(result).toMatchObject({
      correlationId,
      samlResponse: 'c2lnbmVk',
      destination: f.profile.acsUrl,
      relayState: 'opaque-handle',
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(new URL(fetch.mock.calls[0]?.[0].url ?? '').pathname).toBe(
      SIGN_PATH
    );
  });
  it.each([
    ['destination', { destination: 'https://evil.example.test/acs' }],
    ['relay state', { relayState: 'other' }],
    ['expiry', { expiresAt: new Date(0).toISOString() }],
  ])('refuses a reply for another %s', async (_, change) => {
    const input = fields();
    await expect(
      call(input, async () => Response.json({ ...signed(input), ...change }))
    ).rejects.toMatchObject({ code: 'reply_mismatch' });
  });
  it('refuses a reply above the size limit', async () => {
    const input = fields();
    const reply = (length: number) => async () =>
      Response.json({ ...signed(input), samlResponse: 'A'.repeat(length) });
    await expect(call(input, reply(100_000))).resolves.toMatchObject({
      correlationId,
    });
    await expect(call(input, reply(131_072))).rejects.toMatchObject({
      code: 'reply_too_large',
    });
  });
  it('refuses a reply without a well-formed correlation ID', async () => {
    const input = fields();
    await expect(
      call(input, async () =>
        Response.json({
          ...signed(input),
          correlationId: 'person@example.test',
        })
      )
    ).rejects.toThrow();
  });
  it('keeps only a well-formed code and correlation ID from a refusal', async () => {
    await expect(
      call(fields(), async () =>
        Response.json({ error: 'stopped', correlationId }, { status: 503 })
      )
    ).rejects.toMatchObject({ code: 'stopped', correlationId });
    const refusal = call(
      fields(),
      async () =>
        new Response('{"error":"person@example.test","correlationId":7}', {
          status: 500,
        })
    );
    await expect(refusal).rejects.toBeInstanceOf(SignerRefusal);
    await expect(refusal).rejects.toThrow(
      'SSO signer refused: unknown (unknown)'
    );
  });
  it('gives up at the deadline without a second attempt', async () => {
    const fetch = vi.fn(
      (request: Request) =>
        new Promise<Response>((_, reject) => {
          request.signal.addEventListener('abort', () =>
            reject(request.signal.reason)
          );
        })
    );
    await expect(call(fields(), fetch, 20)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('rejects an incomplete statement before calling the signer', async () => {
    const fetch = vi.fn(async (_request: Request) => new Response());
    const input = fields();
    await expect(call({ ...input, kid: 'Not_A_Kid' }, fetch)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});
