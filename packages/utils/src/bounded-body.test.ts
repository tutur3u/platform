import { describe, expect, it } from 'vitest';
import { readBoundedBody } from './bounded-body';

function streamed(total: number, headers?: HeadersInit) {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= total) {
        controller.close();
        return;
      }
      controller.enqueue(new Uint8Array([0x61]));
      pulled += 1;
    },
  });
  const request = new Request('https://meet.test/analysis', {
    method: 'POST',
    headers,
    body,
    duplex: 'half',
  } as RequestInit);
  return { request, pulled: () => pulled };
}

describe('readBoundedBody', () => {
  it('cancels a stream with no Content-Length at the cap', async () => {
    const source = streamed(300);
    expect(source.request.headers.get('content-length')).toBeNull();
    await expect(readBoundedBody(source.request, 256)).resolves.toEqual({
      kind: 'too-large',
    });
    // One queued chunk may already have been pulled when cancel runs.
    expect(source.pulled()).toBeLessThanOrEqual(258);
  });

  it('stops when Content-Length understates the stream', async () => {
    const source = streamed(300, { 'content-length': '8' });
    await expect(readBoundedBody(source.request, 256)).resolves.toEqual({
      kind: 'too-large',
    });
    // One queued chunk may already have been pulled when cancel runs.
    expect(source.pulled()).toBeLessThanOrEqual(258);
  });

  it('rejects a declared oversized length without reading', async () => {
    const source = streamed(20, { 'content-length': '1000' });
    await expect(readBoundedBody(source.request, 256)).resolves.toEqual({
      kind: 'too-large',
    });
    expect(source.pulled()).toBe(0);
  });

  it('returns text that fits', async () => {
    const source = streamed(4);
    await expect(readBoundedBody(source.request, 256)).resolves.toEqual({
      kind: 'ok',
      text: 'aaaa',
    });
    expect(source.pulled()).toBe(4);
  });
});
