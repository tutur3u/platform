import { MEET_AUDIO_REQUEST_MAX_BYTES } from '@tuturuuu/ai/meetings/audio-contract';
import { expect, it, vi } from 'vitest';
import { proxy } from './proxy';
import { dispatchThroughMeetProxy } from './runtime/proxy-bridge';

vi.mock('@tuturuuu/auth/proxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/auth/proxy')>()),
  refreshAppSessionForRequest: async () => {
    const { NextResponse } = await import('next/server');
    return { ok: true, response: NextResponse.next() };
  },
}));

const chunks = '/api/meet-ai/workspace/meeting/chunks';
const batch = '?audioBatch=1';
const twoMiB = 2 * 1024 * 1024;

it.each([
  ['https://tuturuuu.com', '/meet', chunks + batch, 'POST', false, twoMiB, 204],
  ['https://meet.tuturuuu.com', '', chunks, 'POST', true, twoMiB, 204],
  [
    'https://tuturuuu.com',
    '/meet',
    '/api/other' + batch,
    'POST',
    true,
    twoMiB,
    413,
  ],
  ['https://tuturuuu.com', '/meet', chunks, 'POST', false, twoMiB, 413],
  ['https://tuturuuu.com', '/meet', chunks + batch, 'PUT', true, twoMiB, 413],
  [
    'https://tuturuuu.com',
    '/meet',
    chunks + '/extra' + batch,
    'POST',
    true,
    twoMiB,
    413,
  ],
  [
    'https://tuturuuu.com',
    '/meet',
    chunks + batch,
    'POST',
    true,
    MEET_AUDIO_REQUEST_MAX_BYTES + 1,
    413,
  ],
] as const)(
  '%s%s%s %s (batch header %s, %i bytes) returns %i',
  async (origin, basePath, path, method, batchHeader, size, status) => {
    const headers = new Headers({
      'content-length': String(size),
      'content-type': 'application/octet-stream',
      origin,
    });
    if (batchHeader) headers.set('x-meet-audio-batch', '1');
    const dispatch = vi.fn(async (forwarded: Request) => {
      expect((await forwarded.arrayBuffer()).byteLength).toBe(size);
      return new Response(null, { status: 204 });
    });
    const response = await dispatchThroughMeetProxy({
      request: new Request(origin + basePath + path, {
        method,
        headers,
        body: new Uint8Array(size),
      }),
      basePath,
      proxy,
      dispatch,
      waitUntil: () => {},
    });
    expect(response.status).toBe(status);
    if (status === 204) {
      expect(dispatch).toHaveBeenCalledOnce();
    } else {
      expect(dispatch).not.toHaveBeenCalled();
      expect(await response.json()).toEqual({
        error: 'Payload Too Large',
        message: 'Request body exceeds limit',
      });
    }
  }
);
