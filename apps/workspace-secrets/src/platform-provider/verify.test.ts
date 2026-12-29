import { generateKeyPairSync } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { parseProviderCredential } from './config';
import { verifyProviderCredential } from './verify';

it.each([
  [
    'google_ai_studio',
    'generativelanguage.googleapis.com',
    'x-goog-api-key',
    'fixture-value',
  ],
  ['openai', 'api.openai.com', 'authorization', 'Bearer fixture-value'],
  ['anthropic', 'api.anthropic.com', 'x-api-key', 'fixture-value'],
] as const)(
  'checks %s against its own host without following redirects',
  async (provider, host, header, expected) => {
    const credential = parseProviderCredential({
      provider,
      apiKey: 'fixture-value',
    });
    if (!credential) throw new Error('Invalid verification fixture');
    const fetch = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        expect(new URL(String(url)).hostname).toBe(host);
        expect(new Headers(init?.headers).get(header)).toBe(expected);
        expect(init?.redirect).toBe('manual');
        return new Response(null, { status: 401 });
      }
    );
    await expect(verifyProviderCredential(credential, { fetch })).resolves.toBe(
      'rejected'
    );
    expect(fetch).toHaveBeenCalledOnce();
  }
);

it('rejects unsafe key header values', () => {
  expect(
    parseProviderCredential({ provider: 'openai', apiKey: 'fixture\r\ntext' })
  ).toBeNull();
});

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
});
const vertexFixture = {
  provider: 'google_vertex',
  projectId: 'fixture-project',
  location: 'us-central1',
  serviceAccount: {
    type: 'service_account',
    project_id: 'fixture-project',
    token_uri: 'https://oauth2.googleapis.com/token',
    client_email: 'fixture@fixture-project.iam.gserviceaccount.com',
    private_key: privateKey,
  },
};

it('rejects credentials with a supplied OAuth endpoint', () => {
  expect(
    parseProviderCredential({
      ...vertexFixture,
      serviceAccount: {
        ...vertexFixture.serviceAccount,
        token_uri: 'https://example.test/oauth',
      },
    })
  ).toBeNull();
});

it('refuses a redirected credential check', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.redirect('https://elsewhere.invalid', 307));
  expect(
    await verifyProviderCredential(
      { provider: 'openai', apiKey: 'fixture-value' },
      { fetch }
    )
  ).toBe('unavailable');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]?.[1]?.redirect).toBe('manual');
});
it('reports provider errors without returning their content', async () => {
  await expect(
    verifyProviderCredential(
      { provider: 'openai', apiKey: 'fixture-value' },
      {
        fetch: async () => new Response('provider diagnostic', { status: 500 }),
      }
    )
  ).resolves.toBe('unavailable');
});

it('verifies Vertex through the pinned token exchange and selected Google region', async () => {
  const credential = parseProviderCredential(vertexFixture);
  if (!credential) throw new Error('Invalid Vertex verification fixture');

  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ access_token: 'fixture-access' }))
    .mockResolvedValueOnce(Response.json({ totalTokens: 1 }));
  await expect(
    verifyProviderCredential(credential, { fetch, now: () => 100_000 })
  ).resolves.toBe('success');
  expect(fetch).toHaveBeenCalledTimes(2);

  const [oauthUrl, oauthRequest] = fetch.mock.calls[0]!;
  expect(oauthUrl).toBe('https://oauth2.googleapis.com/token');
  expect(oauthRequest?.redirect).toBe('manual');
  const form = oauthRequest?.body as URLSearchParams;
  const encodedClaims = form.get('assertion')?.split('.')[1];
  expect(form.get('grant_type')).toBe(
    'urn:ietf:params:oauth:grant-type:jwt-bearer'
  );
  expect(
    JSON.parse(Buffer.from(encodedClaims ?? '', 'base64url').toString())
  ).toMatchObject({
    aud: 'https://oauth2.googleapis.com/token',
    iss: 'fixture@fixture-project.iam.gserviceaccount.com',
    exp: 400,
  });

  const [vertexUrl, vertexRequest] = fetch.mock.calls[1]!;
  expect(vertexUrl).toBe(
    'https://us-central1-aiplatform.googleapis.com/v1/projects/fixture-project/locations/us-central1/publishers/google/models/gemini-3.5-flash-lite:countTokens'
  );
  expect(new Headers(vertexRequest?.headers).get('authorization')).toBe(
    'Bearer fixture-access'
  );
  expect(vertexRequest?.redirect).toBe('manual');
});

it.each([
  ['API_KEY_INVALID', 'googleapis.com', 'rejected'],
  ['API_KEY_INVALID', 'other.example', 'unavailable'],
  ['OTHER_ERROR', 'googleapis.com', 'unavailable'],
] as const)(
  'classifies a Gemini 400 with %s from %s',
  async (reason, domain, verdict) => {
    await expect(
      verifyProviderCredential(
        { provider: 'google_ai_studio', apiKey: 'fixture-value' },
        {
          fetch: async () =>
            Response.json(
              {
                error: {
                  details: [
                    {
                      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                      domain,
                      reason,
                    },
                  ],
                },
              },
              { status: 400 }
            ),
        }
      )
    ).resolves.toBe(verdict);
  }
);
