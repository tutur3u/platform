import { InternalApiError } from '@tuturuuu/internal-api/client';
import { describe, expect, it, vi } from 'vitest';
import {
  meetLocalePath,
  resolveEventRoomJoin,
} from './resolve-event-room-join';

const requestHeaders = new Headers({ cookie: 'session=1' });
const meetingId = '8d7f2a52-41f4-4c4f-9e5a-1d4f3b6c2a10';

describe('resolveEventRoomJoin', () => {
  it.each(['EduFest', 'edu--fest', 'ab', 'edu%2Ffest', '-edufest', 'admin'])(
    'settles malformed or reserved slug %s without a request',
    async (slug) => {
      const join = vi.fn();
      await expect(
        resolveEventRoomJoin(slug, requestHeaders, { join })
      ).resolves.toEqual({ status: 'not_found' });
      expect(join).not.toHaveBeenCalled();
    }
  );

  it('passes the viewer headers and returns the call path', async () => {
    const join = vi.fn().mockResolvedValue({
      slug: 'edufest-meet',
      title: 'EduFest',
      accessMode: 'signed_in',
      meetingId,
      callPath: `/r/${meetingId}`,
    });
    await expect(
      resolveEventRoomJoin('edufest-meet', requestHeaders, { join })
    ).resolves.toEqual({ status: 'ready', callPath: `/r/${meetingId}` });
    expect(join).toHaveBeenCalledWith('edufest-meet', requestHeaders);
  });

  it('refuses a call path outside the Meet room route', async () => {
    const join = vi.fn().mockResolvedValue({
      slug: 'edufest-meet',
      title: 'EduFest',
      accessMode: 'link',
      meetingId,
      callPath: '//evil.example/r/x',
    });
    await expect(
      resolveEventRoomJoin('edufest-meet', requestHeaders, { join })
    ).rejects.toThrow('invalid call path');
  });

  it.each([
    [503, 'feature_disabled'],
    [404, 'not_found'],
    [410, 'room_archived'],
    [410, 'room_disabled'],
    [401, 'sign_in_required'],
    [403, 'access_denied'],
  ] as const)('maps %i %s to its settled state', async (status, code) => {
    const join = vi.fn().mockRejectedValue(new InternalApiError(code, status));
    await expect(
      resolveEventRoomJoin('edufest-meet', requestHeaders, { join })
    ).resolves.toEqual({ status: code });
  });

  it('propagates unavailable and mismatched failures', async () => {
    for (const failure of [
      new InternalApiError('unavailable', 503),
      new InternalApiError('room_archived', 500),
      new Error('network'),
    ]) {
      await expect(
        resolveEventRoomJoin('edufest-meet', requestHeaders, {
          join: vi.fn().mockRejectedValue(failure),
        })
      ).rejects.toBe(failure);
    }
  });

  it('builds locale-aware Meet paths', () => {
    expect(meetLocalePath('en', '/r/abc')).toBe('/r/abc');
    expect(meetLocalePath('vi', '/e/edufest')).toBe('/vi/e/edufest');
  });
});
