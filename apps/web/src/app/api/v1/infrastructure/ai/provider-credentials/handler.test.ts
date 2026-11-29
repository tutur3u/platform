import { beforeEach, expect, it, vi } from 'vitest';
import { handle } from './handler';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  list: vi.fn(),
  mutate: vi.fn(),
}));
vi.mock('./access', () => ({
  authorize: mocks.auth,
  reply: (data: unknown, status = 200) => Response.json(data, { status }),
}));
vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: () => ({
    env: {
      PLATFORM_PROVIDER_ADMIN: { list: mocks.list, mutate: mocks.mutate },
    },
  }),
}));
const url =
  'https://infrastructure.tuturuuu.com/api/v1/infrastructure/ai/provider-credentials';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue('actor');
});
it('denies reads before querying the broker', async () => {
  mocks.auth.mockResolvedValue(new Response(null, { status: 403 }));
  expect((await handle(new Request(url), 'list')).status).toBe(403);
  expect(mocks.list).not.toHaveBeenCalled();
});
it('denies mutations before reading the body', async () => {
  mocks.auth.mockResolvedValue(new Response(null, { status: 403 }));
  const req = new Request(url, { method: 'POST', body: '{}' });
  expect((await handle(req, 'create')).status).toBe(403);
  expect(req.bodyUsed).toBe(false);
  expect(mocks.mutate).not.toHaveBeenCalled();
});
it('returns the authoritative default even on an empty later page', async () => {
  const cursor = '832d0ca7-913a-48f1-a430-4a4c80f29da3';
  const page = {
    data: [],
    slots: [
      {
        provider: 'openai',
        managed: true,
        epoch: 4,
        defaultCredentialId: cursor,
      },
    ],
  };
  mocks.list.mockResolvedValue(page);
  expect(
    await (await handle(new Request(url + '?cursor=' + cursor), 'list')).json()
  ).toEqual(page);
  expect(mocks.list).toHaveBeenCalledWith(cursor);
});

it('strips undeclared broker fields before returning metadata', async () => {
  const slots = [
    { provider: 'openai', managed: true, epoch: 3, defaultCredentialId: null },
  ];
  mocks.list.mockResolvedValue({
    data: [],
    slots,
    internalDiagnostic: 'fixture',
  });
  expect(await (await handle(new Request(url), 'list')).json()).toEqual({
    data: [],
    slots,
  });
});

it('preserves the client revision guard and returns a normalized conflict', async () => {
  const id = '2fa4649d-739b-4e4a-b925-921f13a75af1';
  const operationId = '25b2f414-7e03-4da2-a303-ef8ccc4ca406';
  const payload = { expectedEpoch: 8, expectedRevision: 3 };
  mocks.mutate.mockResolvedValue({ ok: false, status: 409 });
  const request = new Request(url + '/' + id + '/disable', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': operationId,
    },
    body: JSON.stringify(payload),
  });
  const response = await handle(request, 'disable', id);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'conflict' });
  expect(mocks.mutate).toHaveBeenCalledWith({
    actorId: 'actor',
    id,
    operation: 'disable',
    operationId,
    payload,
  });
});

it('rejects an invalid audit timestamp before issuing a broker call', async () => {
  const id = '832d0ca7-913a-48f1-a430-4a4c80f29da3';
  const request = new Request(
    url + '/' + id + '/events?cursor=00000000000000000000~' + id
  );
  expect((await handle(request, 'events', id)).status).toBe(400);
});
