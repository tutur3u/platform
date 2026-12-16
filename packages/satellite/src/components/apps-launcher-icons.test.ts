import { Boxes } from '@tuturuuu/icons';
import { LAUNCHABLE_APPS } from '@tuturuuu/utils/launchable-apps';
import { describe, expect, it } from 'vitest';
import { getAppLauncherIcon } from './apps-launcher-icons';

describe('getAppLauncherIcon', () => {
  it('maps every launchable app to a dedicated icon (only Apps uses Boxes)', () => {
    const fallbackSlugs = LAUNCHABLE_APPS.filter(
      (app) => app.slug !== 'apps' && getAppLauncherIcon(app) === Boxes
    ).map((app) => app.slug);

    expect(fallbackSlugs).toEqual([]);
  });
});
