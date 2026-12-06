import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { haveTuturuuuDefaultTrust } from '../tuturuuu-trust';

/**
 * Law-based oracle for default Tuturuuu trust. An independent reference
 * predicate is checked against every pair from a grid of identities, and the
 * laws below must hold for each pair:
 *   1. symmetry: trust(a, b) === trust(b, a)
 *   2. conjunction: trust(a, b) === verified(a) && verified(b)
 *   3. display-name invariance: profile names never change the answer
 *   4. unverified absorbs: an unconfirmed address trusts nobody
 */
const TENANT = '11111111-2222-4333-8444-555555555555';

type Subject = {
  email?: string | null;
  email_confirmed_at?: string | null;
  app_metadata?: Record<string, unknown> | null;
  user_metadata?: Record<string, unknown> | null;
  identities?: { provider: string; identity_data?: Record<string, unknown> }[];
};

const EMAILS = [
  'ana@tuturuuu.com',
  'bao@tuturuuu.com',
  'ANA@TUTURUUU.COM',
  'ana@tuturuuu.com.evil.com',
  'ana@evil-tuturuuu.com',
  'ana@sub.tuturuuu.com',
  'ana@xwf.tuturuuu.com',
  'ana@tutur3u.com',
  'ana@b@tuturuuu.com',
  'qa+abcdefgh-1@tuturuuu.com',
  '@tuturuuu.com',
  null,
];
const CONFIRMED = ['2026-01-01T00:00:00Z', null];
const IDENTITIES: Subject['identities'][] = [
  [{ provider: 'email', identity_data: {} }],
  [],
  [{ provider: 'azure', identity_data: { tid: TENANT } }],
  [{ provider: 'azure', identity_data: { tid: 'other-tenant' } }],
];
const APP_METADATA = [{}, { qa_test: true }];

function grid(): Subject[] {
  const subjects: Subject[] = [];
  for (const email of EMAILS)
    for (const email_confirmed_at of CONFIRMED)
      for (const identities of IDENTITIES)
        for (const app_metadata of APP_METADATA)
          subjects.push({
            email,
            email_confirmed_at,
            identities,
            app_metadata,
          });
  return subjects;
}

/** Written from the product rule, not from the implementation. */
function referenceVerified(subject: Subject) {
  const email = subject.email;
  if (!subject.email_confirmed_at || typeof email !== 'string') return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts as [string, string];
  if (!local || /\s/.test(local) || domain !== 'tuturuuu.com') return false;
  if (subject.app_metadata?.qa_test === true) return false;
  if (/^qa\+[a-z0-9]{8}-[0-9]{1,3}@/.test(email.toLowerCase())) return false;
  const identities = subject.identities ?? [];
  if (identities.length === 0) return false;
  return identities
    .filter((identity) => identity.provider === 'azure')
    .every((identity) => identity.identity_data?.tid === TENANT);
}

beforeEach(() => vi.stubEnv('TUTURUUU_AZURE_TENANT_ID', TENANT));
afterEach(() => vi.unstubAllEnvs());

describe('default Tuturuuu trust', () => {
  const subjects = grid();

  it('matches the reference oracle and its laws for every pair', () => {
    let trustedPairs = 0;
    for (const a of subjects) {
      for (const b of subjects) {
        const trusted = haveTuturuuuDefaultTrust(a, b);
        expect(trusted).toBe(haveTuturuuuDefaultTrust(b, a));
        expect(trusted).toBe(referenceVerified(a) && referenceVerified(b));
        if (!a.email_confirmed_at) expect(trusted).toBe(false);
        if (trusted) trustedPairs += 1;
      }
    }
    // Guards against a vacuous grid: some pairs must be trusted.
    expect(trustedPairs).toBeGreaterThan(0);
  });

  it('ignores profile and display names', () => {
    const names = [
      undefined,
      { display_name: 'Tuturuuu Staff' },
      { full_name: 'ana@tuturuuu.com', email: 'ana@tuturuuu.com' },
    ];
    for (const a of subjects) {
      for (const b of subjects.slice(0, 24)) {
        const base = haveTuturuuuDefaultTrust(a, b);
        for (const user_metadata of names) {
          // Auth users carry profile metadata the trust rule must not read.
          const named = { ...a, user_metadata };
          expect(haveTuturuuuDefaultTrust(named, { ...b })).toBe(base);
        }
      }
    }
  });

  it('trusts two confirmed staff accounts and nobody unconfirmed', () => {
    const staff = (email: string): Subject => ({
      email,
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'email', identity_data: {} }],
    });
    expect(
      haveTuturuuuDefaultTrust(
        staff('ana@tuturuuu.com'),
        staff('bao@tuturuuu.com')
      )
    ).toBe(true);
    expect(
      haveTuturuuuDefaultTrust(staff('ana@tuturuuu.com'), {
        ...staff('bao@tuturuuu.com'),
        email_confirmed_at: null,
      })
    ).toBe(false);
    expect(haveTuturuuuDefaultTrust(staff('ana@tuturuuu.com'), null)).toBe(
      false
    );
  });
});
