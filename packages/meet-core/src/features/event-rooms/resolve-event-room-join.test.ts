import { InternalApiError } from '@tuturuuu/internal-api/client';
import { describe, expect, it, vi } from 'vitest';
import {
  meetLocalePath,
  resolveEventRoomJoin,
} from './resolve-event-room-join';

const requestHeaders = new Headers({ cookie: 'session=1' });

describe('resolveEventRoomJoin', () => {
  it.each(['EduFest', 'edu--fest', 'ab', 'edu%2Ffest', '-edufest'])(
    'settles malformed slug %s as not found without a request',
    async (slug) => {
      const resolve = vi.fn();
      await expect(
        resolveEventRoomJoin(slug, requestHeaders, { resolve })
      ).resolves.toEqual({ status: 'not_found' });
      expect(resolve).not.toHaveBeenCalled();
    }
  );

  it('passes the viewer headers and returns the resolution', async () => {
    const resolve = vi
      .fn()
      .mockResolvedValue({ status: 'archived', title: 'EduFest' });
    await expect(
      resolveEventRoomJoin('edufest-meet', requestHeaders, { resolve })
    ).resolves.toEqual({ status: 'archived', title: 'EduFest' });
    expect(resolve).toHaveBeenCalledWith('edufest-meet', requestHeaders);
  });

  it('maps an API 404 to not found', async () => {
    const resolve = vi
      .fn()
      .mockRejectedValue(new InternalApiError('Not found', 404));
    await expect(
      resolveEventRoomJoin('edufest-meet', requestHeaders, { resolve })
    ).resolves.toEqual({ status: 'not_found' });
  });

  it('propagates other failures to the error boundary', async () => {
    const failure = new InternalApiError('Unavailable', 503);
    await expect(
      resolveEventRoomJoin('edufest-meet', requestHeaders, {
        resolve: vi.fn().mockRejectedValue(failure),
      })
    ).rejects.toBe(failure);
  });

  it('builds locale-aware Meet paths', () => {
    expect(meetLocalePath('en', '/r/abc')).toBe('/r/abc');
    expect(meetLocalePath('vi', '/e/edufest')).toBe('/vi/e/edufest');
  });
});
