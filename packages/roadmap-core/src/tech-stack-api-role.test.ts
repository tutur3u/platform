import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectTechStack } from './collect-tech-stack.ts';
import { stackProbeTargets } from './live/stack-probe.ts';
import { TARGET_TECH_STACK } from './tech-stack.ts';

/**
 * Rewise is an API-only native Worker on its own host. Mira is Web's page at
 * tuturuuu.com/mira, never Rewise's target. Kept apart from tech-stack.test.ts
 * so that file stays under the source-size ceiling.
 */
describe('API-only apps', () => {
  const repoRoot = join(import.meta.dirname, '../../..');
  const apps = collectTechStack(repoRoot);
  const byId = (id: string) => apps.find((app) => app.id === id);

  it('classifies Rewise as an API-only Worker on its own host', () => {
    expect(byId('rewise')).toMatchObject({
      role: 'api',
      targetUrl: 'https://rewise.tuturuuu.com',
      current: { ...TARGET_TECH_STACK, url: 'https://rewise.tuturuuu.com' },
    });
    const targets = new Map(stackProbeTargets(apps).map((t) => [t.id, t]));
    expect(targets.get('rewise')?.targetUrl).toBe(
      'https://rewise.tuturuuu.com/api/build-info'
    );
  });

  it('gives the API role to Rewise only', () => {
    expect(byId('shortener')).toBeDefined();
    expect(byId('shortener')?.role).toBeUndefined();
    expect(
      apps.filter((app) => app.role === 'api').map((app) => app.id)
    ).toEqual(['rewise']);
  });
});
