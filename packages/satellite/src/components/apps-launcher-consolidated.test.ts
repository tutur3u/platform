import { LAUNCHER_APPS } from '@tuturuuu/utils/launchable-app-consolidations';
import type { LaunchableApp } from '@tuturuuu/utils/launchable-apps';
import { describe, expect, it } from 'vitest';
import { searchAppsLauncher } from './apps-launcher-search';
import { APP_SEARCH_ITEMS } from './command-launcher/command-launcher-utils';

const copy = (app: LaunchableApp) => ({
  description: `${app.title} description`,
  title: app.title,
});

function slugs(query: string) {
  return searchAppsLauncher(LAUNCHER_APPS, query, copy).map(
    ({ app }) => app.slug
  );
}

describe('apps launcher after app consolidation', () => {
  it('finds the merged home when searching an old app name', () => {
    expect(slugs('parley')[0]).toBe('meet');
    expect(slugs('roleplay')[0]).toBe('meet');
    expect(slugs('lettin')[0]).toBe('wiki');
  });

  it('never lists a consolidated app', () => {
    const listed = slugs('  ');
    for (const slug of ['parley', 'lettin', 'hive', 'mind']) {
      expect(listed).not.toContain(slug);
      expect(APP_SEARCH_ITEMS.map((app) => app.slug)).not.toContain(slug);
    }
    expect(listed).toContain('meet');
    expect(listed).toContain('wiki');
  });
});
