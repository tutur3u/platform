import { expect, it, vi } from 'vitest';

vi.mock('../../runtime', () => ({ MEETING_APP: 'parley' }));

import { MEET_SETTINGS_GROUPS, resolveMeetSettingsTab } from './pages';

it('has no Insights page in Parley, which has no meeting report', () => {
  const pages = MEET_SETTINGS_GROUPS.flatMap((group) => group.pages);
  expect(pages).toContain('joining');
  expect(pages).not.toContain('insights');
  expect(
    resolveMeetSettingsTab('insights', {
      place: 'call',
      manager: false,
      host: true,
      signedIn: true,
    }).tab
  ).toBe('devices');
});
