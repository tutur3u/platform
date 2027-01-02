import { createAppleIntegrityVerifier } from '@tuturuuu/internal-api/native-integrity';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';

/**
 * `proof`: whether a start has to prove with the app's own key that our signed
 * app sends it. Where it isn't required, any program of the person's computer
 * can begin a sign-in, and the press on our page decides. With it, `versions`
 * names the builds that may begin, only from reviewed and signed releases.
 * `stopped` ends single builds of a channel that needs no proof.
 */
type Release = {
  name: string;
  id: string;
  proof: 'required' | 'not-required';
  versions: readonly string[];
  stopped: readonly string[];
};

export const channels = {
  dev: {
    name: 'Tuturuuu (Dev)',
    id: 'com.tuturuuu.desktop.dev',
    proof: 'not-required',
    versions: [],
    stopped: [],
  },
  canary: {
    name: 'Tuturuuu (Canary)',
    id: 'com.tuturuuu.desktop.canary',
    proof: 'required',
    versions: [],
    stopped: [],
  },
  nightly: {
    name: 'Tuturuuu (Nightly)',
    id: 'com.tuturuuu.desktop.nightly',
    proof: 'required',
    versions: [],
    stopped: [],
  },
  stable: {
    name: 'Tuturuuu',
    id: 'com.tuturuuu.desktop',
    proof: 'required',
    versions: [],
    stopped: [],
  },
} as const satisfies Record<string, Release>;

export type Channel = keyof typeof channels;
export const channelNames = Object.keys(channels) as Channel[];

/** Whether this build may begin, or go on with what it has begun. */
export function mayBegin(channel: Channel, version: string, isProven: boolean) {
  const { proof, stopped, versions }: Release = channels[channel];
  if (isProven) return versions.includes(version);
  return proof === 'not-required' && !stopped.includes(version);
}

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
