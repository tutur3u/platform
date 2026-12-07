import { afterEach, describe, expect, it, vi } from 'vitest';
import { canReadDayPlan, dayPlanStaffEmail } from './roadmap-day-plan-access';

const TENANT = '11111111-2222-4333-8444-555555555555';

function viewer(overrides: Record<string, unknown> = {}) {
  return {
    email: 'an@tuturuuu.com',
    email_confirmed_at: '2026-01-01T00:00:00Z',
    app_metadata: {},
    identities: [{ provider: 'email', identity_data: {} }],
    ...overrides,
  };
}

afterEach(() => vi.unstubAllEnvs());

describe('dayPlanStaffEmail', () => {
  it('accepts exactly @tuturuuu.com in any case', () => {
    expect(dayPlanStaffEmail('an@tuturuuu.com')).toBe('an@tuturuuu.com');
    expect(dayPlanStaffEmail('A.N+day@Tuturuuu.COM')).toBe(
      'a.n+day@tuturuuu.com'
    );
  });

  it.each([
    ['a subdomain', 'an@xwf.tuturuuu.com'],
    ['another subdomain', 'an@mail.tuturuuu.com'],
    ['a suffix domain', 'an@tuturuuu.com.evil.com'],
    ['a trailing dot', 'an@tuturuuu.com.'],
    ['a hyphen prefix', 'an@evil-tuturuuu.com'],
    ['a joined prefix', 'an@eviltuturuuu.com'],
    ['a near-miss TLD', 'an@tuturuuu.co'],
    ['a near-miss name', 'an@tuturu.com'],
    ['the old domain', 'an@tutur3u.com'],
    ['a Cyrillic u', 'an@tuturuуu.com'],
    ['a full-width letter', 'an@ｔuturuuu.com'],
    ['a Kelvin sign', 'K@tuturuuu.com'],
    ['a punycode domain', 'an@xn--tuturuuu-9za.com'],
    ['a second @', 'an@evil.com@tuturuuu.com'],
    ['a quoted local part', '"an"@tuturuuu.com'],
    ['inner whitespace', 'a n@tuturuuu.com'],
    ['outer whitespace', ' an@tuturuuu.com'],
    ['a trailing newline', 'an@tuturuuu.com\n'],
    ['an empty local part', '@tuturuuu.com'],
    ['no address', ''],
  ])('rejects %s', (_label, email) => {
    expect(dayPlanStaffEmail(email)).toBeNull();
  });

  it('rejects a non-string', () => {
    expect(dayPlanStaffEmail(null)).toBeNull();
    expect(dayPlanStaffEmail(undefined)).toBeNull();
    expect(dayPlanStaffEmail(['an@tuturuuu.com'])).toBeNull();
  });
});

describe('canReadDayPlan', () => {
  it('admits a confirmed @tuturuuu.com account, in any case', () => {
    expect(canReadDayPlan(viewer())).toBe(true);
    expect(canReadDayPlan(viewer({ email: 'An@Tuturuuu.com' }))).toBe(true);
  });

  it('refuses no user, an unconfirmed email and other domains', () => {
    expect(canReadDayPlan(null)).toBe(false);
    expect(canReadDayPlan(viewer({ email_confirmed_at: null }))).toBe(false);
    expect(canReadDayPlan(viewer({ email: 'an@xwf.tuturuuu.com' }))).toBe(
      false
    );
    expect(canReadDayPlan(viewer({ email: 'an@gmail.com' }))).toBe(false);
    expect(canReadDayPlan(viewer({ email: 'an@tuturuuу.com' }))).toBe(false);
  });

  it('refuses a banned account until the ban ends', () => {
    const now = Date.parse('2026-12-08T00:00:00Z');
    expect(
      canReadDayPlan(viewer({ banned_until: '2026-12-09T00:00:00Z' }), now)
    ).toBe(false);
    // An unreadable ban date counts as a ban.
    expect(canReadDayPlan(viewer({ banned_until: 'forever' }), now)).toBe(
      false
    );
    expect(
      canReadDayPlan(viewer({ banned_until: '2026-12-01T00:00:00Z' }), now)
    ).toBe(true);
    expect(canReadDayPlan(viewer({ banned_until: null }), now)).toBe(true);
  });

  it('refuses QA test accounts', () => {
    expect(canReadDayPlan(viewer({ app_metadata: { qa_test: true } }))).toBe(
      false
    );
    expect(
      canReadDayPlan(viewer({ email: 'qa+abcd1234-1@tuturuuu.com' }))
    ).toBe(false);
  });

  it('refuses an account with no identity', () => {
    expect(canReadDayPlan(viewer({ identities: [] }))).toBe(false);
  });

  it('refuses an Azure identity from another tenant', () => {
    vi.stubEnv('TUTURUUU_AZURE_TENANT_ID', TENANT);
    const azure = (tid: string) =>
      viewer({ identities: [{ provider: 'azure', identity_data: { tid } }] });
    expect(canReadDayPlan(azure(TENANT))).toBe(true);
    expect(canReadDayPlan(azure('99999999-2222-4333-8444-555555555555'))).toBe(
      false
    );
  });
});
