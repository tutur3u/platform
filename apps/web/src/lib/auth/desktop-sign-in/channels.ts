import { createAppleIntegrityVerifier } from '@tuturuuu/internal-api/native-integrity';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';

// Populate only from reviewed, signed release receipts. No version is trusted yet.
export const channels = {
  dev: {
    name: 'Tuturuuu (Dev)',
    id: 'com.tuturuuu.desktop.dev',
    host: 'dev.desktop.tuturuuu.com',
    versions: [],
  },
  canary: {
    name: 'Tuturuuu (Canary)',
    id: 'com.tuturuuu.desktop.canary',
    host: 'canary.desktop.tuturuuu.com',
    versions: [],
  },
  nightly: {
    name: 'Tuturuuu (Nightly)',
    id: 'com.tuturuuu.desktop.nightly',
    host: 'nightly.desktop.tuturuuu.com',
    versions: [],
  },
  stable: {
    name: 'Tuturuuu',
    id: 'com.tuturuuu.desktop',
    host: 'desktop.tuturuuu.com',
    versions: [],
  },
} as const;

export type Channel = keyof typeof channels;
export const channelNames = Object.keys(channels) as Channel[];

export function verifierFor(channel: Channel, version: string) {
  const { id, versions } = channels[channel];
  const approved: readonly string[] = versions;
  if (!approved.includes(version)) throw new Error('unsupported-build');
  return createAppleIntegrityVerifier({
    teamId: '8H6TTBD6T8',
    bundleId: id,
    signingIdentifier: id,
    platform: 'macos',
    allowedValidationCategories: [6],
    allowedBundleVersions: [version],
    allowDevelopment: false,
  });
}

type Account = NonNullable<
  Parameters<typeof isVerifiedTuturuuuStaffSession>[0]
> & {
  id: string;
  is_anonymous?: boolean;
};

// Until the server can verify current invitations and consent, both private
// channels require a verified staff account. Ignore app-supplied membership.
export function eligible(channel: Channel, user: Account) {
  if (!user.id || user.is_anonymous || !user.email || !user.email_confirmed_at)
    return false;
  if (channel === 'nightly' || channel === 'stable') return true;
  return (
    (channel === 'dev' || channel === 'canary') &&
    isVerifiedTuturuuuStaffSession(user)
  );
}
