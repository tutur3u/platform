import { describe, expect, it } from 'vitest';
// The CI fleet registry that decides which apps production publication covers.
import { PRODUCTION_FLEET } from '../../../../../scripts/ci/production-fleet.mjs';
import { DEPLOY_PATHS } from './deploy-paths';
import { PRODUCTION_PROJECTS } from './projects';

type FleetEntry = { class: string; identity?: string | null };

describe('PRODUCTION_PROJECTS', () => {
  it('probes every public build-info identity in the production fleet', () => {
    const probed = new Set(
      PRODUCTION_PROJECTS.flatMap((project) =>
        'url' in project.probe ? [project.probe.url] : []
      )
    );
    const missing = Object.entries(
      PRODUCTION_FLEET as Record<string, FleetEntry>
    )
      .filter(([, entry]) => entry.class !== 'inactive' && entry.identity)
      .filter(([, entry]) => !probed.has(entry.identity as string))
      .map(([app]) => app);
    expect(missing).toEqual([]);
  });

  it('has unique ids and https probes only', () => {
    const ids = PRODUCTION_PROJECTS.map((project) => project.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const project of PRODUCTION_PROJECTS) {
      if ('url' in project.probe)
        expect(project.probe.url.startsWith('https://')).toBe(true);
    }
  });

  it('gives every platform project a deploy path, and no stray paths', () => {
    const ids = new Set(PRODUCTION_PROJECTS.map((project) => project.id));
    expect(Object.keys(DEPLOY_PATHS).filter((id) => !ids.has(id))).toEqual([]);
    const withoutPath = PRODUCTION_PROJECTS.filter(
      (project) =>
        project.group !== 'external' &&
        project.id !== 'docs' &&
        !DEPLOY_PATHS[project.id]
    ).map((project) => project.id);
    expect(withoutPath).toEqual([]);
  });

  it('marks fleet-held apps as held', () => {
    const fleet = PRODUCTION_FLEET as Record<string, FleetEntry>;
    for (const project of PRODUCTION_PROJECTS) {
      if (project.held) expect(fleet[project.id]?.class).toBe('held');
    }
  });
});
