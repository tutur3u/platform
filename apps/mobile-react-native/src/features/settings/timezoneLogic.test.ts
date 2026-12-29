import {
  buildTimezoneChoices,
  createTimezoneChoice,
  formatGmtOffset,
  formatTimezoneLabel,
  formatTimezoneRateLimitMessage,
  getTimezoneOffsetMinutes,
  matchesTimezoneChoice,
  resolveEffectiveTimezone,
  resolveTimezoneRowDisplay,
} from './timezoneLogic';

describe('timezoneLogic', () => {
  const january = new Date(Date.UTC(2026, 0, 15, 12, 0, 0));
  const july = new Date(Date.UTC(2026, 6, 15, 12, 0, 0));

  test('computes offsets for today using shared zonedTime logic including DST and half-hours', () => {
    expect(getTimezoneOffsetMinutes('Asia/Ho_Chi_Minh', january)).toBe(420);
    expect(getTimezoneOffsetMinutes('Asia/Saigon', january)).toBe(420);
    expect(getTimezoneOffsetMinutes('Asia/Kolkata', january)).toBe(330);
    expect(getTimezoneOffsetMinutes('America/New_York', january)).toBe(-300);
    expect(getTimezoneOffsetMinutes('America/New_York', july)).toBe(-240);
    expect(getTimezoneOffsetMinutes('UTC', january)).toBe(0);
    expect(getTimezoneOffsetMinutes('Not/AZone', january)).toBeNull();
  });

  test('formats GMT offsets and friendly city labels in English and Vietnamese', () => {
    expect(formatGmtOffset(420)).toBe('GMT+7');
    expect(formatGmtOffset(330)).toBe('GMT+5:30');
    expect(formatGmtOffset(-300)).toBe('GMT\u22125');
    expect(formatGmtOffset(0)).toBe('GMT');
    expect(formatGmtOffset(null)).toBe('');

    expect(
      formatTimezoneLabel('Asia/Saigon', { at: january, locale: 'en' })
    ).toBe('Ho Chi Minh City\u00a0(GMT+7)');
    expect(
      formatTimezoneLabel('Asia/Saigon', { at: january, locale: 'vi' })
    ).toBe('TP. Hồ Chí Minh\u00a0(GMT+7)');
    expect(formatTimezoneLabel('UTC', { at: january, locale: 'en' })).toBe(
      'UTC'
    );
  });

  test('splits city/region, handles Etc/GMT POSIX sign inversion, and sorts west to east', () => {
    const buenosAires = createTimezoneChoice(
      'America/Argentina/Buenos_Aires',
      january
    );
    expect(buenosAires.city).toBe('Buenos Aires');
    expect(buenosAires.region).toBe('America · Argentina');

    const fixed = createTimezoneChoice('Etc/GMT+12', january);
    expect(fixed.city).toBe('GMT\u221212');
    expect(fixed.region).toBe('');
    expect(matchesTimezoneChoice(fixed, 'etc/gmt+12')).toBe(true);

    const sorted = buildTimezoneChoices(
      ['Asia/Tokyo', 'UTC', 'America/New_York'],
      january
    );
    expect(sorted.map((item) => item.id)).toEqual([
      'America/New_York',
      'UTC',
      'Asia/Tokyo',
    ]);
  });

  test('matches search queries across city, id, diacritics, and offset spellings', () => {
    const newYork = createTimezoneChoice('America/New_York', january);
    for (const query of [
      'new york',
      'New_York',
      'america',
      'gmt-5',
      'utc-5',
      '-05:00',
      'GMT\u22125',
    ]) {
      expect(matchesTimezoneChoice(newYork, query)).toBe(true);
    }
    expect(matchesTimezoneChoice(newYork, 'paris')).toBe(false);

    const hcmVi = createTimezoneChoice('Asia/Ho_Chi_Minh', january, 'vi');
    expect(matchesTimezoneChoice(hcmVi, 'ho chi minh')).toBe(true);
  });

  test('resolves precedence personal -> workspace -> device and row display', () => {
    expect(
      resolveEffectiveTimezone({
        personal: 'auto',
        workspace: 'Asia/Ho_Chi_Minh',
        device: 'UTC',
      })
    ).toBe('Asia/Ho_Chi_Minh');

    expect(
      resolveEffectiveTimezone({
        personal: 'America/New_York',
        workspace: 'Asia/Ho_Chi_Minh',
        device: 'UTC',
      })
    ).toBe('America/New_York');

    expect(
      resolveEffectiveTimezone({
        personal: 'auto',
        workspace: 'auto',
        device: 'UTC',
      })
    ).toBe('UTC');

    const autoDisplay = resolveTimezoneRowDisplay(
      {
        personal: 'auto',
        workspace: 'Asia/Saigon',
        device: 'UTC',
        loading: false,
        resolved: true,
        personalLoaded: true,
        workspaceLoaded: true,
      },
      { workspace: false, locale: 'en', at: january }
    );
    expect(autoDisplay).toEqual({
      value: 'Ho Chi Minh City\u00a0(GMT+7)',
      badge: 'Auto',
    });
  });

  test('formats 429 rate-limit diagnostics without unknown or invented fields', () => {
    const message = formatTimezoneRateLimitMessage(
      {
        status: 429,
        retryAfterSeconds: 45,
        rateLimit:
          'reason=backend-auth-rate-limit; caller=authenticated; scope=unknown',
      },
      { coolingDown: true, locale: 'en' }
    );
    expect(message).toContain(
      'Too many requests. Please wait before retrying.'
    );
    expect(message).toContain('45 seconds');
    expect(message).toContain('reason=backend-auth-rate-limit');
    expect(message).not.toContain('unknown');

    const vercelChallenge = formatTimezoneRateLimitMessage(
      {
        status: 429,
        rateLimit: 'reason=upstream-or-edge; challenge=vercel',
      },
      { coolingDown: true, locale: 'en' }
    );
    expect(vercelChallenge).toContain('Vercel security challenge');
  });
});
