import { describe, expect, it, vi } from 'vitest';
import { handle, type RouterEnv } from './http';

const origin = 'https://deploy.example';
const statusPath = '/v1/projects/calendar/environments/production/status';
const releasePath =
  '/v1/projects/calendar/environments/production/hold/release';
const registryPath = '/v1/ci/main';
const credentials = {
  Authorization: 'Bearer operator-fixture',
  'X-Deploy-Actor': 'operator-1',
};

function fixture() {
  const env = {
    enabled: true,
    ciEnabled: true,
    audience: 'fixture-audience',
    repositoryId: '123',
    operatorToken: 'operator-fixture',
    keys: vi.fn<RouterEnv['keys']>().mockResolvedValue(null),
    now: () => Date.UTC(2026, 10, 29),
    call: vi.fn<RouterEnv['call']>().mockResolvedValue({
      ok: true,
      value: { stopped: false, lanes: [] },
    }),
    ciCall: vi.fn<RouterEnv['ciCall']>().mockResolvedValue({
      ok: true,
      value: { stopped: false },
    }),
  } satisfies RouterEnv;
  const request = (pathname: string, method = 'GET') =>
    handle(
      new Request(origin + pathname, { method, headers: credentials }),
      env
    );
  return { env, request };
}

describe('coordinator path admission', () => {
  it.each([
    ['extra slash', statusPath.replace('/calendar/', '/calendar//'), 'GET'],
    ['empty first segment', `/${statusPath}`, 'GET'],
    ['trailing empty segment', `${statusPath}/`, 'GET'],
    ['encoded slash', statusPath.replace('calendar/', 'calendar%2F'), 'GET'],
    [
      'encoded traversal segment',
      statusPath.replace('calendar', '%2e%2e%2fcalendar'),
      'GET',
    ],
    [
      'traversal across the project segment',
      statusPath.replace('/calendar', '/calendar/..'),
      'GET',
    ],
    [
      'overlong segment',
      statusPath.replace('calendar', 'a'.repeat(2049)),
      'GET',
    ],
    ['Unicode segment', statusPath.replace('calendar', 'calendár'), 'GET'],
    ['missing segment', statusPath.replace('/calendar', ''), 'GET'],
    ['wrong method', statusPath, 'POST'],
    ['extra release segment', `${releasePath}/extra`, 'POST'],
    ['CI empty segment', '/v1/ci//main', 'GET'],
    ['incorrect CI method', registryPath, 'PUT'],
  ])('rejects %s before any service call', async (_, path, method) => {
    const { env, request } = fixture();

    const response = await request(path, method);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: 'NOT_FOUND',
      message: 'Not found',
    });
    expect(env.call).not.toHaveBeenCalled();
    expect(env.ciCall).not.toHaveBeenCalled();
    expect(env.keys).not.toHaveBeenCalled();
  });

  it('routes canonical environment and CI reads to exactly one object each', async () => {
    const { env, request } = fixture();
    const status = await request(statusPath);
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ stopped: false, lanes: [] });
    expect(env.call).toHaveBeenCalledExactlyOnceWith(
      'calendar:production',
      { project: 'calendar', environment: 'production' },
      { op: 'status' }
    );
    expect(env.ciCall).not.toHaveBeenCalled();

    const registry = await request(registryPath);
    expect(registry.status).toBe(200);
    expect(await registry.json()).toEqual({ stopped: false });
    expect(env.ciCall).toHaveBeenCalledExactlyOnceWith({ op: 'status' });
    expect(env.call).toHaveBeenCalledTimes(1);
    expect(env.keys).not.toHaveBeenCalled();
  });
});
