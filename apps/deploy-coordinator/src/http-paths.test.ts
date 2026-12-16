import { describe, expect, it, vi } from 'vitest';
import { handle, type RouterEnv } from './http';

const origin = 'https://deploy.example';
const envPath = '/v1/projects/calendar/environments/production';
const statusPath = `${envPath}/status`;
const releasePath = `${envPath}/hold/release`;
const deploymentId = '00000000-0000-4000-8000-000000000001';
const deploymentPath = `${envPath}/deployments/${deploymentId}`;
const registryPath = '/v1/ci/main';
const registrationSha = 'a'.repeat(40);
const credentials = {
  Authorization: 'Bearer operator-fixture',
  'X-Deploy-Actor': 'operator-1',
};

function fixture() {
  const env = {
    enabled: true,
    ciEnabled: true,
    upskiiEnabled: true,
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
  const request = (
    pathname: string,
    method = 'GET',
    preserveRawUrl = false
  ) => {
    const url = origin + pathname;
    const incoming = new Request(url, { method, headers: credentials });
    if (preserveRawUrl) Object.defineProperty(incoming, 'url', { value: url });
    return handle(incoming, env);
  };
  return { env, request };
}

describe('coordinator path admission', () => {
  it.each([
    ['extra slash', statusPath.replace('/calendar/', '/calendar//'), 'GET'],
    ['empty first segment', `/${statusPath}`, 'GET'],
    ['trailing empty segment', `${statusPath}/`, 'GET'],
    ['health trailing slash', '/health/', 'GET'],
    ['health leading duplicate slash', '//health', 'GET'],
    ['projects trailing slash', '/v1/projects/', 'GET'],
    [
      'deployment duplicate slash',
      `${envPath}/deployments//${deploymentId}`,
      'GET',
    ],
    ['encoded slash', statusPath.replace('calendar/', 'calendar%2F'), 'GET'],
    [
      'encoded lowercase slash',
      statusPath.replace('calendar/', 'calendar%2f'),
      'GET',
    ],
    [
      'double-encoded slash',
      statusPath.replace('calendar/', 'calendar%252f'),
      'GET',
    ],
    [
      'encoded traversal segment',
      statusPath.replace('calendar', '%2e%2e%2fcalendar'),
      'GET',
    ],
    [
      'double-encoded traversal segment',
      statusPath.replace('calendar', '%252e%252e'),
      'GET',
    ],
    [
      'double-encoded traversal in CI branch',
      '/v1/ci/%252e%252e/registrations',
      'GET',
    ],
    [
      'traversal across the project segment',
      statusPath.replace('/calendar', '/calendar/..'),
      'GET',
    ],
    [
      'encoded backslash in project',
      statusPath.replace('calendar', 'calendar%5c'),
      'GET',
    ],
    [
      'encoded uppercase backslash in env',
      statusPath.replace('production', 'production%5C'),
      'GET',
    ],
    [
      'double-encoded backslash in deployment id',
      `${envPath}/deployments/${deploymentId}%255c`,
      'GET',
    ],
    ['encoded backslash in CI branch', '/v1/ci/main%5cstatus', 'GET'],
    ['null byte on health', '/health%00', 'GET'],
    [
      'null byte in project',
      statusPath.replace('calendar', 'calendar%00'),
      'GET',
    ],
    [
      'null byte in environment',
      statusPath.replace('production', 'production%00'),
      'GET',
    ],
    ['null byte in status', `${statusPath}%00`, 'GET'],
    ['null byte in deployment id', `${deploymentPath}%00`, 'GET'],
    ['null byte in action', `${deploymentPath}/cancel%00`, 'POST'],
    ['null byte in CI branch', `${registryPath}%00`, 'GET'],
    [
      'null byte in CI registration sha',
      `${registryPath}/registrations/${registrationSha}%00`,
      'GET',
    ],
    [
      'overlong segment',
      statusPath.replace('calendar', 'a'.repeat(2049)),
      'GET',
    ],
    [
      'overlong multi-segment path',
      `${envPath}/${'seg/'.repeat(1200)}status`,
      'GET',
    ],
    [
      'overlong CI registration segment',
      `${registryPath}/registrations/${'a'.repeat(4096)}`,
      'GET',
    ],
    ['Unicode segment', statusPath.replace('calendar', 'calendár'), 'GET'],
    ['missing segment', statusPath.replace('/calendar', ''), 'GET'],
    ['unknown app prefix', '/unknown-app/status', 'GET'],
    [
      'unknown API version',
      '/v2/projects/calendar/environments/production',
      'GET',
    ],
    [
      'unknown project id',
      '/v1/projects/unknown-app/environments/production/status',
      'GET',
    ],
    [
      'unknown environment',
      '/v1/projects/calendar/environments/qa/status',
      'GET',
    ],
    ['unknown CI branch', '/v1/ci/staging', 'GET'],
    ['unknown deployment action', `${deploymentPath}/unknown`, 'POST'],
    [
      'ready on non-production calendar',
      '/v1/projects/calendar/environments/staging/ready',
      'GET',
    ],
    [
      'ready on non-production upskii',
      '/v1/projects/upskii/environments/staging/ready',
      'GET',
    ],
    ['extra release segment', `${releasePath}/extra`, 'POST'],
    ['CI empty segment', '/v1/ci//main', 'GET'],
    ['CI trailing slash', `${registryPath}/`, 'GET'],
    ['health POST mismatch', '/health', 'POST'],
    ['health HEAD mismatch', '/health', 'HEAD'],
    ['projects POST mismatch', '/v1/projects', 'POST'],
    ['snapshot POST mismatch', envPath, 'POST'],
    ['status POST mismatch', statusPath, 'POST'],
    ['status HEAD mismatch', statusPath, 'HEAD'],
    [
      'upskii ready POST mismatch',
      '/v1/projects/upskii/environments/production/ready',
      'POST',
    ],
    ['stop GET mismatch', `${envPath}/stop`, 'GET'],
    ['resume GET mismatch', `${envPath}/resume`, 'GET'],
    ['hold release GET mismatch', releasePath, 'GET'],
    ['deployments GET mismatch', `${envPath}/deployments`, 'GET'],
    ['deployment read POST mismatch', deploymentPath, 'POST'],
    ['claim GET mismatch', `${deploymentPath}/claim`, 'GET'],
    ['cancel DELETE mismatch', `${deploymentPath}/cancel`, 'DELETE'],
    ['CI status POST mismatch', registryPath, 'POST'],
    ['CI status PUT mismatch', registryPath, 'PUT'],
    ['CI stop GET mismatch', `${registryPath}/stop`, 'GET'],
    ['CI resume DELETE mismatch', `${registryPath}/resume`, 'DELETE'],
    ['CI registrations PUT mismatch', `${registryPath}/registrations`, 'PUT'],
    [
      'CI registration read POST mismatch',
      `${registryPath}/registrations/${registrationSha}`,
      'POST',
    ],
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

  it.each([
    ['unparsed dot-dot to status', `${envPath}/ignored/../status`, 'GET'],
    [
      'unparsed encoded dot-dot to status',
      `${envPath}/ignored/%2e%2e/status`,
      'GET',
    ],
    ['unparsed dot segment to status', `${envPath}/./status`, 'GET'],
    [
      'unparsed backslash path to status',
      '/v1/projects/calendar\\environments\\production\\status',
      'GET',
    ],
    ['unparsed dot-dot to CI status', '/v1/ci/ignored/../main', 'GET'],
    ['unparsed encoded dot-dot to health', '/ignored/%2e%2e/health', 'GET'],
    ['unparsed backslash to health', '\\health', 'GET'],
  ])(
    'rejects %s when request.url preserves raw spelling',
    async (_, path, method) => {
      const { env, request } = fixture();

      const response = await request(path, method, true);
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        error: 'NOT_FOUND',
        message: 'Not found',
      });
      expect(env.call).not.toHaveBeenCalled();
      expect(env.ciCall).not.toHaveBeenCalled();
      expect(env.keys).not.toHaveBeenCalled();
    }
  );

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
