import { describe, expect, it, vi } from 'vitest';
import { receiveHallAction, receiveWebhook, signWebhook } from './receiver';

describe('receiver byte limits', () => {
  it.each(['Hall', 'Mira'])(
    'cancels an oversized %s request before auth or parsing',
    async (receiver) => {
      const chunk = new TextEncoder().encode('é'.repeat(4096));
      const cancel = vi.fn();
      let chunks = 0;
      const request = {
        headers: new Headers({ 'Content-Length': '1' }),
        body: new ReadableStream<typeof chunk>(
          {
            pull(controller) {
              if (chunks++ < 4) controller.enqueue(chunk);
              else controller.close();
            },
            cancel,
          },
          { highWaterMark: 0 }
        ),
      };
      const commit = vi.fn(async () => 200);
      const claimNonce = vi.fn(async () => true);
      const allow = vi.fn(() => true);
      const status =
        receiver === 'Hall'
          ? await receiveHallAction({
              request,
              path: '/edufest/api/ops/actions',
              key: new Uint8Array(32),
              nowSeconds: 0,
              policy: { shards: new Set(), features: new Set() },
              claimNonce,
              commit,
            })
          : await receiveWebhook({
              request,
              secret: 'x'.repeat(32),
              now: 0,
              namespace: 'test',
              allow,
              commit,
            });

      expect(status).toBe(413);
      expect(chunks).toBe(3);
      expect(cancel).toHaveBeenCalledOnce();
      expect(commit).not.toHaveBeenCalled();
      expect(claimNonce).not.toHaveBeenCalled();
      expect(allow).not.toHaveBeenCalled();
    }
  );

  it('verifies the original UTF-8 when a code point spans chunks', async () => {
    const body = '{"note":"é"}';
    const bytes = new TextEncoder().encode(body);
    const split = bytes.indexOf(0xc3) + 1;
    const secret = 'x'.repeat(32);
    const commit = vi.fn(async () => 204);
    const status = await receiveWebhook({
      request: {
        headers: new Headers({
          'Idempotency-Key': 'unicode',
          'X-Edufest-Timestamp': '1',
          'X-Edufest-Signature': await signWebhook(secret, 1, body),
        }),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(0, split));
            controller.enqueue(bytes.subarray(split));
            controller.close();
          },
        }),
      },
      secret,
      now: 1,
      namespace: 'test',
      allow: () => true,
      commit,
    });
    expect(status).toBe(204);
    expect(commit).toHaveBeenCalledWith('test:unicode', expect.any(String), {
      note: 'é',
    });
  });
});
