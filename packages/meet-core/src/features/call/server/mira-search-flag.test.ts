import { afterEach, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ app: 'meet' }));
vi.mock('server-only', () => ({}));
vi.mock('../../../runtime', () => ({
  get MEETING_APP() {
    return runtime.app;
  },
}));

import { isMeetMiraSearchEnabled } from './mira-search-flag';

afterEach(() => {
  vi.unstubAllEnvs();
  runtime.app = 'meet';
});

it.each([undefined, '', 'true', 'TRUE', 'yes'])(
  'keeps Mira Search on when MEET_MIRA_SEARCH_ENABLED is %j',
  (value) => {
    vi.stubEnv('MEET_MIRA_SEARCH_ENABLED', value);
    expect(isMeetMiraSearchEnabled()).toBe(true);
  }
);

it.each(['false', 'FALSE', ' 0 '])('turns Mira Search off for %j', (value) => {
  vi.stubEnv('MEET_MIRA_SEARCH_ENABLED', value);
  expect(isMeetMiraSearchEnabled()).toBe(false);
});

it('never searches in Parley', () => {
  runtime.app = 'parley';
  expect(isMeetMiraSearchEnabled()).toBe(false);
});
