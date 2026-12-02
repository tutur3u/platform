import { afterEach, expect, it, vi } from 'vitest';
import { localLedger, meetLiveSetup } from './byok-app-evidence';

afterEach(() => vi.unstubAllGlobals());

class SocketFixture extends EventTarget {
  static current: SocketFixture;
  close = vi.fn();

  constructor() {
    super();
    SocketFixture.current = this;
  }

  frame(state: string) {
    this.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({ type: 'state', state }),
      })
    );
  }
}

it('requires the provider-confirmed listening state after the initial connecting state', async () => {
  vi.stubGlobal('WebSocket', SocketFixture);
  const pending = meetLiveSetup('http://127.0.0.1/meet', 'fixture-ticket');
  const socket = SocketFixture.current;
  socket.frame('connecting');
  socket.frame('listening');
  await expect(pending).resolves.toBe(socket);
});

it('fails if the lease and socket open without the Gemini setup confirmation', async () => {
  vi.stubGlobal('WebSocket', SocketFixture);
  const pending = meetLiveSetup('http://127.0.0.1/meet', 'fixture-ticket');
  const socket = SocketFixture.current;
  socket.dispatchEvent(new Event('open'));
  socket.frame('connecting');
  socket.frame('ended');
  await expect(pending).rejects.toThrow('provider setup was not confirmed');
  expect(socket.close).toHaveBeenCalledOnce();
});

const credential = { id: 'fixture', revision: 2 };

it.each([
  [
    {
      credentialSource: 'workspace',
      credentialRef: 'fixture:2',
      billing: 'byok',
    },
    0,
    null,
    credential,
    true,
  ],
  [
    {
      credentialSource: 'workspace',
      credentialRef: 'fixture:3',
      billing: 'byok',
    },
    0,
    null,
    credential,
    false,
  ],
  [
    { credentialSource: 'platform', billing: 'credits' },
    1,
    'hold',
    'managed',
    true,
  ],
  [
    { credentialSource: 'platform', billing: 'credits' },
    0,
    'hold',
    'managed',
    false,
  ],
] as const)(
  'requires the correct per-run billing result %#',
  async (metadata, amount, reservation, payer, passes) => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json([
          {
            id: 'c0000000-0000-4000-8000-000000000001',
            status: 'succeeded',
            billed_credits: amount,
            reserved_credits: amount,
            reservation_id: reservation,
            metadata,
          },
        ])
      )
      .mockResolvedValueOnce(Response.json([{ billed_credits: amount }]));
    vi.stubGlobal('fetch', fetcher);
    const proof = localLedger(
      'http://127.0.0.1',
      'fixture',
      'ws',
      'actor'
    ).verifyText('meeting', 'qa-request', payer);
    if (passes) await expect(proof).resolves.toBeUndefined();
    else await expect(proof).rejects.toThrow();
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('qa-request');
    expect(String(fetcher.mock.calls[1]?.[0])).toContain(
      'c0000000-0000-4000-8000-000000000001'
    );
  }
);
