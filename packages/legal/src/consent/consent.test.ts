import { describe, expect, it } from 'vitest';
import { getLegalDocument } from '../documents';
import { ageBandForAge, calendarDateInZone, completedYears } from './age';
import {
  CONSENT_BUNDLE_DOCUMENTS,
  consentPurposesForAgeBand,
  evaluateConsentSubmission,
  getConsentDocument,
} from './bundle';
import { CONSENT_PURPOSES, REQUIRED_CONSENT_PURPOSE_IDS } from './purposes';

const today = { year: 2026, month: 12, day: 17 };
const required = [...REQUIRED_CONSENT_PURPOSE_IDS];

describe('age arithmetic', () => {
  it('counts a birthday as reached on the day itself', () => {
    expect(completedYears({ year: 2010, month: 12, day: 17 }, today)).toBe(16);
    expect(completedYears({ year: 2010, month: 12, day: 18 }, today)).toBe(15);
  });

  it('reaches a 29 February birthday on 1 March in a non-leap year', () => {
    const dob = { year: 2008, month: 2, day: 29 };
    expect(completedYears(dob, { year: 2026, month: 2, day: 28 })).toBe(17);
    expect(completedYears(dob, { year: 2026, month: 3, day: 1 })).toBe(18);
  });

  it('rejects impossible, future and implausible dates', () => {
    expect(completedYears({ year: 2010, month: 2, day: 30 }, today)).toBeNull();
    expect(completedYears({ year: 2010, month: 13, day: 1 }, today)).toBeNull();
    expect(completedYears({ year: 2027, month: 1, day: 1 }, today)).toBeNull();
    expect(completedYears({ year: 1890, month: 1, day: 1 }, today)).toBeNull();
    expect(
      completedYears({ year: 2010.5, month: 1, day: 1 }, today)
    ).toBeNull();
  });

  it('maps each threshold to its band', () => {
    expect(ageBandForAge(12)).toBe('under_13');
    expect(ageBandForAge(13)).toBe('guardian_required');
    expect(ageBandForAge(15)).toBe('guardian_required');
    expect(ageBandForAge(16)).toBe('minor_16_17');
    expect(ageBandForAge(17)).toBe('minor_16_17');
    expect(ageBandForAge(18)).toBe('adult');
  });

  it('uses the Vietnam calendar date by default', () => {
    // 17:30 UTC on 16 Dec is already 17 Dec in Ho Chi Minh City.
    expect(calendarDateInZone(new Date('2026-12-16T17:30:00Z'))).toEqual(today);
  });
});

describe('consent submission', () => {
  const adult = { year: 1990, month: 5, day: 1 };
  const sixteen = { year: 2010, month: 1, day: 1 };

  it('accepts required purposes only and records every optional one as denied', () => {
    const result = evaluateConsentSubmission({
      dateOfBirth: adult,
      grantedPurposes: required,
      today,
    });
    expect(result).toEqual({
      ok: true,
      ageBand: 'adult',
      granted: required,
      denied: CONSENT_PURPOSES.filter((p) => !p.required).map((p) => p.id),
    });
  });

  it('refuses a submission missing a required purpose', () => {
    expect(
      evaluateConsentSubmission({
        dateOfBirth: adult,
        grantedPurposes: ['terms_and_legal_obligations', 'ai_processing'],
        today,
      })
    ).toEqual({ ok: false, reason: 'required_purpose_missing' });
  });

  it('refuses unknown purposes', () => {
    expect(
      evaluateConsentSubmission({
        dateOfBirth: adult,
        grantedPurposes: [...required, 'sell_my_data'],
        today,
      })
    ).toEqual({ ok: false, reason: 'invalid_purpose' });
  });

  it('refuses self sign-up below 16 without exposing the date of birth', () => {
    const result = evaluateConsentSubmission({
      dateOfBirth: { year: 2011, month: 6, day: 1 },
      grantedPurposes: required,
      today,
    });
    expect(result).toEqual({
      ok: false,
      ageBand: 'guardian_required',
      reason: 'age_not_eligible',
    });
    expect(JSON.stringify(result)).not.toContain('2011');
    expect(
      evaluateConsentSubmission({
        dateOfBirth: { year: 2016, month: 1, day: 1 },
        grantedPurposes: required,
        today,
      })
    ).toMatchObject({ ok: false, ageBand: 'under_13' });
  });

  it('never offers or accepts improving AI below 18', () => {
    expect(
      consentPurposesForAgeBand('minor_16_17').map((p) => p.id)
    ).not.toContain('ai_improvement');
    expect(
      evaluateConsentSubmission({
        dateOfBirth: sixteen,
        grantedPurposes: [...required, 'ai_improvement'],
        today,
      })
    ).toEqual({ ok: false, reason: 'invalid_purpose' });
    const minor = evaluateConsentSubmission({
      dateOfBirth: sixteen,
      grantedPurposes: required,
      today,
    });
    expect(minor).toMatchObject({ ok: true, ageBand: 'minor_16_17' });
    if (minor.ok) expect(minor.denied).not.toContain('ai_improvement');
  });

  it('requires exactly the two purposes the service cannot run without', () => {
    expect(required).toEqual(['terms_and_legal_obligations', 'core_service']);
    expect(
      CONSENT_PURPOSES.find((p) => p.id === 'ai_processing')?.required
    ).toBe(false);
  });
});

describe('consent documents', () => {
  it('publishes every bundle document in both locales with the pinned version', () => {
    for (const locale of ['en', 'vi'] as const) {
      for (const link of CONSENT_BUNDLE_DOCUMENTS) {
        const document =
          link.kind === 'terms' ||
          link.kind === 'privacy' ||
          link.kind === 'subprocessors'
            ? getLegalDocument(link.kind, locale)
            : getConsentDocument(link.kind, locale);
        expect(document.locale).toBe(locale);
        expect(document.version).toBe(link.version);
        expect(document.reviewRequired).toBe(true);
        expect(document.sections.length).toBeGreaterThan(0);
      }
    }
  });

  it('describes only controls that exist while the consent gate is off', () => {
    // The consent screen, the Consents page, the age check and the
    // "Improving AI" choice are not live, so no published page may rely on them.
    // The website analytics button is behind NEXT_PUBLIC_COOKIE_CONSENT_BANNER,
    // AI retention only counts rows, and Teach can save an AI-suggested grade.
    const unavailable =
      /Settings › Privacy › Consents|Cài đặt › Quyền riêng tư › Đồng ý|Agree and continue|Đồng ý và tiếp tục|Improving AI|Cải thiện AI|age band|nhóm tuổi|impact assessment|đánh giá tác động|transfer mechanism|cơ chế chuyển dữ liệu|no-training|không huấn luyện và|\*\*Privacy settings\*\*|\*\*Cài đặt quyền riêng tư\*\*|AI alone|chỉ dựa vào AI|days by default|mặc định lưu/iu;
    for (const locale of ['en', 'vi'] as const) {
      for (const { kind } of CONSENT_BUNDLE_DOCUMENTS) {
        const document =
          kind === 'terms' || kind === 'privacy' || kind === 'subprocessors'
            ? getLegalDocument(kind, locale)
            : getConsentDocument(kind, locale);
        expect(JSON.stringify(document), `${locale}/${kind}`).not.toMatch(
          unavailable
        );
      }
    }
  });

  it('labels every purpose in both languages', () => {
    for (const purpose of CONSENT_PURPOSES) {
      for (const locale of ['en', 'vi'] as const) {
        expect(purpose.label[locale].length).toBeGreaterThan(10);
        expect(purpose.description[locale].length).toBeGreaterThan(10);
      }
    }
  });

  it('no longer cites the repealed Decree 13/2023 in the live Terms or Privacy Policy', () => {
    for (const locale of ['en', 'vi'] as const) {
      for (const kind of ['terms', 'privacy'] as const) {
        expect(JSON.stringify(getLegalDocument(kind, locale))).not.toMatch(
          /13\/2023/u
        );
      }
    }
  });
});
