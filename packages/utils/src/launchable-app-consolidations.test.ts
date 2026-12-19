import { describe, expect, it } from 'vitest';
import {
  CONSOLIDATED_LAUNCHABLE_APPS,
  isConsolidatedLaunchableApp,
  LAUNCHER_APPS,
} from './launchable-app-consolidations';
import { getLaunchableApp, LAUNCHABLE_APPS } from './launchable-apps';

const launcherSlugs = LAUNCHER_APPS.map((app) => app.slug);
const launcherApp = (slug: string) =>
  LAUNCHER_APPS.find((app) => app.slug === slug);

describe('launcher app consolidations', () => {
  it('maps Parley to Meet, Lettin to Wiki and Hive and Mind to Worlds', () => {
    expect(CONSOLIDATED_LAUNCHABLE_APPS).toEqual({
      hive: 'worlds',
      lettin: 'wiki',
      mind: 'worlds',
      parley: 'meet',
    });
  });

  it('lists no consolidated app as its own launcher entry', () => {
    for (const slug of ['parley', 'lettin', 'hive', 'mind']) {
      expect(isConsolidatedLaunchableApp(slug)).toBe(true);
      expect(launcherSlugs).not.toContain(slug);
    }
    expect(isConsolidatedLaunchableApp('meet')).toBe(false);
    expect(isConsolidatedLaunchableApp('toString')).toBe(false);
  });

  it('keeps registry entries so legacy hosts still resolve', () => {
    for (const slug of ['parley', 'lettin', 'hive', 'mind']) {
      expect(getLaunchableApp(slug)?.slug).toBe(slug);
    }
  });

  it('keeps every other app in registry order', () => {
    expect(launcherSlugs).toEqual(
      LAUNCHABLE_APPS.map((app) => app.slug).filter(
        (slug) => !['parley', 'lettin', 'hive', 'mind'].includes(slug)
      )
    );
  });

  it('adds the consolidated names to the host app aliases', () => {
    expect(launcherApp('meet')?.aliases).toEqual(
      expect.arrayContaining(['Parley', 'Scenario training', 'Roleplay'])
    );
    expect(launcherApp('wiki')?.aliases).toEqual(
      expect.arrayContaining(['(Tu)lettin', 'Worldbuilding'])
    );
    expect(launcherApp('wiki')?.aliases).toEqual(
      expect.arrayContaining([...(getLaunchableApp('wiki')?.aliases ?? [])])
    );
    expect(launcherApp('finance')).toBe(getLaunchableApp('finance'));
  });

  it('adds no alias twice', () => {
    for (const app of LAUNCHER_APPS) {
      const names = app.aliases.map((alias) => alias.toLowerCase());
      expect(new Set(names).size).toBe(names.length);
    }
  });
});
