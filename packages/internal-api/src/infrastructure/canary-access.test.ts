import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import {
  changeCanaryAccess,
  deleteDesktopInstall,
  listCanaryAccess,
  listCanaryAccessRecord,
  listCanaryInstalls,
  reportDesktopInstall,
} from './canary-access';

const baseUrl = 'https://web.example.test';
const path = '/api/v1/infrastructure/canary-access';
it('keeps the blocking entry for the administrator without serializing its address', async () => {
  const block = { id: randomUUID(), email: 'base@tuturuuu.com' };
  const fetch = vi.fn(async () =>
    Response.json({ code: 'blocked', error: 'blocked', block }, { status: 409 })
  );
  const error = await changeCanaryAccess(
    {
      action: 'except',
      rule: 'allowed',
      id: randomUUID(),
      email: 'base+tag@tuturuuu.com',
      revision: 1,
      requestId: randomUUID(),
    },
    { baseUrl, fetch }
  ).catch((error) => error);
  expect(error).toMatchObject({
    code: 'blocked',
    status: 409,
    canaryBlock: block,
  });
  expect(JSON.stringify(error)).not.toContain(block.email);
});
it('keeps addresses out of URLs, sends the original revision and follows both cursors', async () => {
  const fetch = vi.fn().mockImplementation(async () => Response.json({}));
  const options = { baseUrl, fetch };
  const id = randomUUID(),
    requestId = randomUUID(),
    at = '2027-01-01T10:00:00.000001Z';
  const change = {
    action: 'except',
    rule: 'blocked',
    id,
    email: 'guest@example.test',
    revision: 2,
    requestId,
  } as const;
  await listCanaryAccess({ invitedAt: at, id }, options);
  await changeCanaryAccess(change, options);
  await listCanaryAccessRecord({ at, id }, options);
  await listCanaryInstalls(id, options);
  const calls = fetch.mock.calls.map(([url, init]) => ({
    url: new URL(url),
    init,
  }));
  expect(calls.map((c) => c.url.pathname)).toEqual([
    path,
    path,
    path + '/record',
    path + '/installs',
  ]);
  for (const c of calls) {
    expect(c.init.cache).toBe('no-store');
    expect(c.url.href).not.toContain('guest');
  }
  expect(calls[1]?.init.body).toBe(JSON.stringify(change));
  expect(calls[2]?.url.searchParams.get('before')).toBe(at);
  expect(calls[3]?.url.searchParams.get('after')).toBe(id);
});
it('resends a pending deletion with only the ID, without browser cookies or redirects', async () => {
  const fetch = vi
    .fn()
    .mockImplementation(async () => new Response(null, { status: 204 }));
  const options = {
    baseUrl,
    fetch,
    defaultHeaders: { authorization: 'Bearer fixture' },
  };
  const installId = randomUUID();
  await reportDesktopInstall(
    { installId, channel: 'nightly', build: 2, version: '1.2.3' },
    options
  );
  fetch.mockRejectedValueOnce(new TypeError('offline'));
  await expect(deleteDesktopInstall(installId, options)).rejects.toThrow(
    'offline'
  );
  await deleteDesktopInstall(installId, options);
  for (const [url, init] of fetch.mock.calls) {
    expect(url).toBe(baseUrl + '/api/v1/desktop/installs');
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    if (init.method === 'DELETE')
      expect(JSON.parse(init.body)).toEqual({ installId });
  }
  expect(fetch).toHaveBeenCalledTimes(3);
});
it('keeps an older invitation page usable when extra APIs are absent', async () => {
  const legacy = { items: [], blocks: [], more: false };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(legacy))
    .mockImplementation(async () =>
      Response.json({ code: 'off' }, { status: 404 })
    );
  const options = { baseUrl, fetch };
  expect(await listCanaryAccess(undefined, options)).toEqual(legacy);
  await expect(
    listCanaryAccessRecord(undefined, options)
  ).rejects.toMatchObject({ status: 404 });
  await expect(listCanaryInstalls(undefined, options)).rejects.toMatchObject({
    status: 404,
  });
});
