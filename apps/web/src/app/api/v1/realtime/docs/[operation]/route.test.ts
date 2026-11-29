import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  verify: vi.fn(),
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {},
  accountPrivateRpc: mocks.rpc,
}));
vi.mock('@tuturuuu/realtime/core/token', () => ({
  verifyRealtimePayload: mocks.verify,
}));
vi.mock('@/lib/documents/realtime-content', () => ({
  projectDocsContent: vi.fn(),
}));

import { POST } from './route';

const scope = {
  workspace: randomUUID(),
  document: randomUUID(),
  epoch: randomUUID(),
};

function stopRequest(body: BodyInit | null) {
  return new Request('https://tuturuuu.com/api/v1/realtime/docs/stop', {
    method: 'POST',
    headers: { Authorization: 'Bearer ticket', 'x-docs-cursor': '-1' },
    body,
    // Streams need half-duplex in the WHATWG Request constructor.
    ...(body instanceof ReadableStream && { duplex: 'half' }),
  } as RequestInit);
}

describe('docs realtime recovery of an unseeded room', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DOCS_REALTIME_SERVICE_SECRET = 'service-secret';
    mocks.verify.mockReturnValue({
      ...scope,
      aud: 'tuturuuu.docs.service',
      operation: 'stop',
      recovery: true,
      exp: Math.floor(Date.now() / 1000) + 30,
    });
  });

  it.each([
    ['no body', null],
    ['an empty stream', new ReadableStream({ start: (c) => c.close() })],
  ])('releases the room when the request has %s', async (_label, body) => {
    const response = await POST(stopRequest(body), {
      params: Promise.resolve({ operation: 'stop' }),
    });
    expect(response.status).toBe(204);
    expect(mocks.rpc).toHaveBeenCalledWith('docs_realtime_stop', {
      p_workspace: scope.workspace,
      p_document: scope.document,
      p_epoch: scope.epoch,
      p_cursor: -1,
    });
  });

  it('rejects an unseeded marker that carries bytes', async () => {
    const response = await POST(stopRequest(new Uint8Array([1])), {
      params: Promise.resolve({ operation: 'stop' }),
    });
    expect(response.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
