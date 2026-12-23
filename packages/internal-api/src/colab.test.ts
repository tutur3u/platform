import { afterEach, expect, it, vi } from 'vitest';
import { colabRequest } from './colab';

afterEach(() => vi.unstubAllGlobals());

it('can stop waiting for an answer', async () => {
  const request = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal('fetch', request);
  const { signal } = new AbortController();
  await colabRequest('/logout', {}, { signal });
  expect(request).toHaveBeenCalledExactlyOnceWith(
    '/api/logout',
    expect.objectContaining({ method: 'POST', signal })
  );
});
