import { describe, expect, it, vi } from 'vitest';
import { runDeployStatusCommand } from './deploy-status';

describe('ttr deploy status', () => {
  const env = {
    DEPLOY_COORDINATOR_OPERATOR_TOKEN: 'operator-fixture',
    DEPLOY_COORDINATOR_OPERATOR_ACTOR: 'operator',
  };

  it('returns operator status without extra response fields', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        stopped: true,
        lanes: [
          {
            lane: 'default',
            held: false,
            currentSha: 'a'.repeat(40),
            inFlight: null,
            queuedCount: 0,
            queued: [],
            lastFailure: null,
            internal: 'redacted',
          },
        ],
      })
    );
    const write = vi.fn();
    await runDeployStatusCommand(['status', 'upskii', '--json'], {
      env,
      request,
      write,
    });
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[0].toString()).toBe(
      'https://deploy.tuturuuu.com/v1/projects/upskii/environments/production/status'
    );
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      redirect: 'error',
      headers: {
        Authorization: 'Bearer operator-fixture',
        'X-Deploy-Actor': 'operator',
      },
    });
    const result = JSON.parse(write.mock.calls[0]?.[0]);
    expect(result).toMatchObject({ project: 'upskii', stopped: true });
    expect(result.lanes[0]).not.toHaveProperty('internal');
  });

  it('requires operator configuration before any request', async () => {
    const request = vi.fn<typeof fetch>();
    await expect(
      runDeployStatusCommand(['status', 'upskii'], { env: {}, request })
    ).rejects.toThrow('DEPLOY_COORDINATOR_OPERATOR_TOKEN');
    expect(request).not.toHaveBeenCalled();
  });
});
