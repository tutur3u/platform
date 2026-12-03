import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import {
  guardApiProxyBody,
  isHandlerAdmittedBodyRequest,
} from '../api-proxy-body';

const TEST_URL = 'https://example.test/api/v1/workspaces/personal/items';

describe('guardApiProxyBody', () => {
  it('returns null without consuming the body when within the byte limit', async () => {
    const payload = JSON.stringify({ value: 'ok' });
    const req = new NextRequest(TEST_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(payload)),
      },
      body: payload,
    });

    await expect(
      guardApiProxyBody(req, Buffer.byteLength(payload))
    ).resolves.toBeNull();
    await expect(req.text()).resolves.toBe(payload);
  });

  it('returns 413 with private, no-store when Content-Length exceeds the limit', async () => {
    const req = new NextRequest(TEST_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': '65',
      },
      body: 'ok',
    });

    const res = await guardApiProxyBody(req, 64);
    expect(res).not.toBeNull();
    expect(res?.status).toBe(413);
    expect(res?.headers.get('cache-control')).toBe('private, no-store');
    await expect(res?.json()).resolves.toEqual({
      error: 'Payload Too Large',
      message: 'Request body exceeds limit',
    });
  });

  it('returns 413 with private, no-store when the streamed body exceeds the limit without Content-Length', async () => {
    const req = new NextRequest(TEST_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(65),
    });
    expect(req.headers.get('content-length')).toBeNull();

    const res = await guardApiProxyBody(req, 64);
    expect(res).not.toBeNull();
    expect(res?.status).toBe(413);
    expect(res?.headers.get('cache-control')).toBe('private, no-store');
    await expect(res?.json()).resolves.toEqual({
      error: 'Payload Too Large',
      message: 'Request body exceeds limit',
    });
  });

  it('returns 413 with private, no-store when a spoofed Content-Length understates an oversized body', async () => {
    const req = new NextRequest(TEST_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': '1',
      },
      body: 'x'.repeat(65),
    });

    const res = await guardApiProxyBody(req, 64);
    expect(res).not.toBeNull();
    expect(res?.status).toBe(413);
    expect(res?.headers.get('cache-control')).toBe('private, no-store');
    await expect(res?.json()).resolves.toEqual({
      error: 'Payload Too Large',
      message: 'Request body exceeds limit',
    });
  });
});

it('leaves chat file uploads for the handler to admit before a body read', () => {
  const admitted = new NextRequest(
    'https://meet.tuturuuu.com/api/meet-call/5e5217de-9bb3-4e20-8d99-526ad3e7e34f/files',
    { method: 'POST' }
  );
  const other = new NextRequest(
    'https://meet.tuturuuu.com/api/meet-call/5e5217de-9bb3-4e20-8d99-526ad3e7e34f/token',
    { method: 'POST' }
  );
  expect(isHandlerAdmittedBodyRequest(admitted)).toBe(true);
  expect(isHandlerAdmittedBodyRequest(other)).toBe(false);
});
