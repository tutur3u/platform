import { expect, test, vi } from 'vitest';
import worker from './worker.ts';

vi.mock('@tanstack/react-start/server-entry', () => ({
  default: { fetch: () => new Response(null, { status: 404 }) },
}));

const apex = 'https://tuturuuu.com';
const legacy = 'https://worlds.tuturuuu.com';

test('serves the mounted build info without caching', async () => {
  const env = { WORLDS_VIEWER_ORIGIN: apex };
  const response = await worker.fetch(
    new Request(apex + '/worlds/api/build-info'),
    env
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({
    app: 'worlds',
    basePath: '/worlds',
    ok: true,
  });
  expect(
    (await worker.fetch(new Request(apex + '/api/build-info'), env)).status
  ).toBe(404);
});

test.each(['/hive', '/hive/scene/room'])(
  'redirects the legacy Worlds section %s with its query',
  async (path) => {
    const response = await worker.fetch(
      new Request(`${apex}/worlds${path}?a=1&a=2&view=3d`),
      { WORLDS_VIEWER_ORIGIN: apex }
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('Location')).toBe(
      `/worlds/labs${path.slice(5)}?a=1&a=2&view=3d`
    );
  }
);

test.each(['/login', '/verify-token'])(
  'keeps %s available only on the configured non-apex origin',
  async (path) => {
    const apexRequest = new Request(apex + path);
    const legacyRequest = new Request(legacy + path + '?nextUrl=%2Fworlds');
    expect(
      (await worker.fetch(apexRequest, { WORLDS_VIEWER_ORIGIN: apex })).status
    ).toBe(404);
    expect(
      (await worker.fetch(legacyRequest, { WORLDS_VIEWER_ORIGIN: apex })).status
    ).toBe(404);
    const response = await worker.fetch(legacyRequest, {
      WORLDS_VIEWER_ORIGIN: legacy,
    });
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe(
      `/worlds${path}?nextUrl=%2Fworlds`
    );
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  }
);

test('dispatches auth, logout and room paths at the mount', async () => {
  const env = { WORLDS_VIEWER_ORIGIN: apex };
  expect(
    (await worker.fetch(new Request(apex + '/worlds/login'), env)).status
  ).toBe(503);
  expect(
    (await worker.fetch(new Request(apex + '/worlds/verify-token'), env)).status
  ).toBe(503);
  expect(
    (
      await worker.fetch(
        new Request(apex + '/worlds/logout', {
          method: 'POST',
          headers: { Origin: apex },
        }),
        env
      )
    ).status
  ).toBe(303);
  expect(
    (await worker.fetch(new Request(apex + '/worlds/api/room'), env)).status
  ).toBe(426);
});
