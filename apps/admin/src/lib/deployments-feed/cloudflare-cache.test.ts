import { describe, expect, it, vi } from 'vitest';
import {
  COLD_TTL_MS,
  createCloudflareCache,
  FAILURE_BACKOFF_MS,
  HOT_RESERVE,
  HOT_TTL_MS,
  HOT_WINDOW_MS,
  READ_BUDGET,
  SCRIPTS_RESERVE,
} from './cloudflare-cache';
import type { CloudflareDeploymentInput } from './model';

const SCRIPT = 'tuturuuu-mastermind';

const deployment = (
  createdAt: number,
  versionId = 'v-a'
): CloudflareDeploymentInput => ({
  script: SCRIPT,
  id: `d-${versionId}`,
  createdAt,
  trigger: 'deployment',
  message: null,
  author: null,
  versionId,
  versionPercent: 100,
});

describe('Cloudflare read budget', () => {
  it('shares one upstream read between concurrent viewers', async () => {
    const now = 10 * HOT_WINDOW_MS;
    const cache = createCloudflareCache(() => now);
    let release: (value: CloudflareDeploymentInput[]) => void = () => {};
    const deployments = vi.fn(
      () =>
        new Promise<CloudflareDeploymentInput[]>((resolve) => {
          release = resolve;
        })
    );
    const reader = cache.wrap({
      scripts: async () => [SCRIPT],
      deployments,
      versions: async () => [],
      errors: () => [],
    });
    const viewers = Array.from({ length: 5 }, () => reader.deployments(SCRIPT));
    await vi.waitFor(() => expect(deployments).toHaveBeenCalled());
    release([deployment(now)]);
    const results = await Promise.all(viewers);
    expect(deployments).toHaveBeenCalledTimes(1);
    expect(results.every((rows) => rows?.[0]?.versionId === 'v-a')).toBe(true);
  });

  it('backs off after a failure and keeps serving the last good value', async () => {
    let now = 10 * HOT_WINDOW_MS;
    const cache = createCloudflareCache(() => now);
    let fail = false;
    const deployments = vi.fn(async () =>
      fail ? null : [deployment(now - 1000)]
    );
    const reader = cache.wrap({
      scripts: async () => [SCRIPT],
      deployments,
      versions: async () => [],
      errors: () => [],
    });
    await reader.deployments(SCRIPT);
    fail = true;
    now += HOT_TTL_MS;
    expect((await reader.deployments(SCRIPT))?.[0]?.versionId).toBe('v-a');
    expect(deployments).toHaveBeenCalledTimes(2);
    now += HOT_TTL_MS;
    expect((await reader.deployments(SCRIPT))?.[0]?.versionId).toBe('v-a');
    expect(deployments).toHaveBeenCalledTimes(2);
    now += FAILURE_BACKOFF_MS;
    await reader.deployments(SCRIPT);
    expect(deployments).toHaveBeenCalledTimes(3);
  });

  it('stops cold reads first and never exceeds the window budget', async () => {
    let now = 10 * HOT_WINDOW_MS;
    const cache = createCloudflareCache(() => now);
    const deployments = vi.fn(async () => [deployment(0)]);
    const scripts = vi.fn(async () => [SCRIPT]);
    const reader = cache.wrap(
      {
        scripts,
        deployments,
        versions: async () => [],
        errors: () => [],
      },
      (script) => script.startsWith('hot-')
    );
    for (let index = 0; index < READ_BUDGET; index += 1)
      await reader.deployments(`cold-${index}`);
    expect(deployments).toHaveBeenCalledTimes(READ_BUDGET - HOT_RESERVE);
    for (let index = 0; index < READ_BUDGET; index += 1)
      await reader.deployments(`hot-${index}`);
    expect(deployments).toHaveBeenCalledTimes(READ_BUDGET - SCRIPTS_RESERVE);
    // Discovering new Workers keeps a reserve hot polling cannot spend.
    await reader.scripts();
    expect(scripts).toHaveBeenCalledTimes(1);
    now += COLD_TTL_MS;
    await reader.deployments('cold-new');
    expect(deployments).toHaveBeenCalledTimes(
      READ_BUDGET - SCRIPTS_RESERVE + 1
    );
  });

  it('asks again after a failed versions read', async () => {
    let now = 10 * HOT_WINDOW_MS;
    const cache = createCloudflareCache(() => now);
    let fail = true;
    const versions = vi.fn(async () => (fail ? null : []));
    const reader = cache.wrap({
      scripts: async () => [SCRIPT],
      deployments: async () => [deployment(now - 2 * HOT_WINDOW_MS)],
      versions,
      errors: () => [],
    });
    await reader.deployments(SCRIPT);
    await reader.versions(SCRIPT);
    fail = false;
    now += FAILURE_BACKOFF_MS;
    await reader.versions(SCRIPT);
    expect(versions).toHaveBeenCalledTimes(2);
  });

  it('asks about a serving version once, even when the page omits it', async () => {
    let now = 10 * HOT_WINDOW_MS;
    const cache = createCloudflareCache(() => now);
    let serving = 'v-old';
    let inflight = false;
    const versions = vi.fn(async () => []);
    const reader = cache.wrap(
      {
        scripts: async () => [SCRIPT],
        deployments: async () => [deployment(now - 2 * HOT_WINDOW_MS, serving)],
        versions,
        errors: () => [],
      },
      () => inflight
    );
    await reader.deployments(SCRIPT);
    await reader.versions(SCRIPT);
    for (let poll = 0; poll < 5; poll += 1) {
      now += HOT_TTL_MS;
      await reader.versions(SCRIPT);
    }
    expect(versions).toHaveBeenCalledTimes(1);
    // A new serving version is read well before the cold interval.
    serving = 'v-new';
    inflight = true;
    await reader.deployments(SCRIPT);
    inflight = false;
    await reader.versions(SCRIPT);
    expect(versions).toHaveBeenCalledTimes(2);
  });
});
