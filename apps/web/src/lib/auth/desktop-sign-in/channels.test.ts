import { expect, it } from 'vitest';
import { channelNames, channels, eligible, mayBegin } from './channels';

const member = {
  id: 'person',
  email: 'person@tuturuuu.com',
  email_confirmed_at: '2026-01-01',
  identities: [{ provider: 'google', identity_data: {} }],
};
const outside = { ...member, email: 'person@example.org' };

it('keeps every signing identity separate and closed', () => {
  const apps = Object.values(channels);
  expect(new Set(apps.map((app) => app.id)).size).toBe(4);
  for (const app of apps) expect(app.versions).toHaveLength(0);
  // Each other channel waits for a security reading of its own.
  const open = channelNames.filter((name) => mayBegin(name, 'any', false));
  expect(open).toEqual(['dev']);
  for (const name of channelNames)
    expect(mayBegin(name, 'any', true)).toBe(false);
});

it.each(channelNames)('checks %s eligibility', (channel) => {
  expect(eligible(channel, member)).toBe(true);
  expect(eligible(channel, outside)).toBe(
    channel === 'nightly' || channel === 'stable'
  );
  expect(eligible(channel, { ...member, is_anonymous: true })).toBe(false);
  expect(eligible(channel, { ...member, email_confirmed_at: null })).toBe(
    false
  );
});

it('keeps both private channels staff-only even with a claimed invitation', () => {
  const claimed = {
    ...outside,
    user_metadata: { invited: true, accepted: true },
  };
  expect(eligible('dev', claimed)).toBe(false);
  expect(eligible('canary', claimed)).toBe(false);
  expect(eligible('canary', { ...member, identities: [] })).toBe(false);
});
