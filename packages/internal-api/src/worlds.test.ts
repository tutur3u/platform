import { expect, test, vi } from 'vitest';
import {
  generateWorkspaceWorldDraft,
  getWorkspaceWorldDraft,
  saveWorkspaceWorldDraft,
} from './worlds';

const baseUrl = 'https://web.example.test';
const draftEndpoint = `${baseUrl}/api/v1/workspaces/ws%2F1/worlds/draft`;
const world = {
  schemaVersion: 1,
  id: 'edufest-hall',
  bounds: { width: 10, depth: 10 },
  spawns: [{ x: 1, z: 2, heading: 0 }],
  objects: [
    {
      id: 'stage',
      kind: 'platform',
      x: 5,
      z: 5,
      width: 3,
      depth: 2,
      elevation: 1,
      heading: 90,
      assetId: 'asset-1',
    },
  ],
  assets: [{ id: 'asset-1', kind: 'model', digest: 'a'.repeat(64) }],
};

function fixture(body: unknown, status = 200) {
  const calls: Request[] = [];
  const fetch: typeof globalThis.fetch = vi.fn(async (input, init) => {
    calls.push(new Request(input, init));
    return Response.json(body, { status });
  });
  const options = {
    baseUrl,
    fetch,
    defaultHeaders: { Authorization: 'Bearer test-credential' },
  };
  return { calls, options };
}

test('reads a workspace draft from Web with the shared client options', async () => {
  const result = { status: 'ok', draft: { revision: 0, world } };
  const { calls, options } = fixture(result);
  await expect(getWorkspaceWorldDraft('ws/1', options)).resolves.toEqual(
    result
  );
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe(draftEndpoint);
  expect(calls[0]?.method).toBe('GET');
  expect(calls[0]?.cache).toBe('no-store');
  expect(calls[0]?.headers.get('Authorization')).toBe('Bearer test-credential');
});

test.each([
  { status: 'ok', httpStatus: 200 },
  { status: 'stale', httpStatus: 409 },
])(
  'saves revision and geometry and returns the $status draft',
  async ({ status, httpStatus }) => {
    const result = { status, draft: { revision: 2, world } };
    const { calls, options } = fixture(result, httpStatus);
    const payload = {
      revision: 1,
      geometry: [
        {
          id: 'stage',
          x: 5,
          z: 5,
          width: 3,
          depth: 2,
          elevation: 1,
          heading: 90 as const,
        },
      ],
    };
    await expect(
      saveWorkspaceWorldDraft('ws/1', payload, options)
    ).resolves.toEqual(result);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(draftEndpoint);
    expect(calls[0]?.method).toBe('PUT');
    expect(calls[0]?.headers.get('Content-Type')).toBe('application/json');
    expect(await calls[0]?.json()).toEqual(payload);
  }
);

const generationPayload = {
  requestId: '6b0dde69-66e8-4eb3-b0ac-5ca0755e90fc',
  worldId: 'f22165c8-737e-4a33-bb9c-28e87e54db46',
  instruction: 'Place a platform in the middle',
};
test.each([
  { ...generationPayload },
  {
    ...generationPayload,
    attachment: { mediaType: 'text/plain' as const, data: 'aGFsbA==' },
  },
])(
  'posts the documented generation payload and returns a World draft',
  async (payload) => {
    const result = { status: 'ok', draft: { ...world, id: payload.worldId } };
    const { calls, options } = fixture(result);
    await expect(
      generateWorkspaceWorldDraft('ws/1', payload, options)
    ).resolves.toEqual(result);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      `${baseUrl}/api/v1/workspaces/ws%2F1/worlds/generation`
    );
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers.get('Content-Type')).toBe('application/json');
    expect(await calls[0]?.json()).toEqual(payload);
  }
);

test.each([
  { status: 'invalid', httpStatus: 400 },
  { status: 'credits-unavailable', httpStatus: 402 },
  { status: 'forbidden', httpStatus: 403 },
  { status: 'duplicate', httpStatus: 409 },
  { status: 'invalid-output', httpStatus: 422 },
  { status: 'rate-limited', httpStatus: 429 },
  { status: 'unavailable', httpStatus: 503 },
])(
  'preserves the generation $status response',
  async ({ status, httpStatus }) => {
    const { calls, options } = fixture({ status }, httpStatus);
    await expect(
      generateWorkspaceWorldDraft('ws/1', generationPayload, options)
    ).resolves.toEqual({ status });
    expect(calls).toHaveLength(1);
  }
);

test('preserves the Web AI consent error code', async () => {
  const { options } = fixture({ code: 'ai_consent_required' }, 403);
  await expect(
    generateWorkspaceWorldDraft('ws/1', generationPayload, options)
  ).rejects.toMatchObject({
    name: 'InternalApiError',
    status: 403,
    code: 'ai_consent_required',
  });
});

test('rejects malformed draft and unexpected conflict bodies', async () => {
  const invalid = fixture({ status: 'ok', draft: { revision: 1 } });
  await expect(
    getWorkspaceWorldDraft('ws/1', invalid.options)
  ).rejects.toMatchObject({
    name: 'InternalApiError',
    status: 200,
  });
  const conflict = fixture({ status: 'stale' }, 409);
  await expect(
    saveWorkspaceWorldDraft(
      'ws/1',
      { revision: 1, geometry: [] },
      conflict.options
    )
  ).rejects.toMatchObject({
    name: 'InternalApiError',
    status: 409,
  });
});

test.each(['', '.', '..'])(
  'rejects dot-segment or empty workspace id %j without calling fetch',
  async (invalidWsId) => {
    const { calls, options } = fixture({ status: 'ok' });
    await expect(
      getWorkspaceWorldDraft(invalidWsId, options)
    ).rejects.toMatchObject({
      name: 'InternalApiError',
      status: 400,
    });
    expect(calls).toHaveLength(0);
  }
);
