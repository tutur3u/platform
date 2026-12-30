import {
  firstDayOfWeekToJsIndex,
  jsIndexToFirstDayOfWeek,
  normalizeFirstDayOfWeek,
  resolveFirstDayOfWeek,
  resolveFirstDayOfWeekIndex,
} from '../firstDayOfWeek';
import {
  currencyFractionDigits,
  formatMinorMoney,
  formatMoney,
  MASKED_AMOUNT,
  moneyAccessibilityLabel,
  UNICODE_MINUS,
  UNREADABLE_AMOUNT,
} from '../money';
import {
  compileLocalIlike,
  localIlike,
  matchesFoldedSearch,
  normalizeSearchText,
} from '../searchText';
import { parseTimestamp, parseTimestampStrict } from '../timestamp';
import { parseHttpUrl, resolveAbsoluteHttpUrl } from '../url';

describe('shared/timestamp', () => {
  test('parses space/T separators, 2-digit/4-digit/colon offsets, Z, and 0..6 decimals without Date.parse', () => {
    expect(parseTimestamp('2026-06-01 12:00:00+00')?.toISOString()).toBe(
      '2026-06-01T12:00:00.000Z'
    );
    expect(parseTimestamp('2026-06-01 12:00:00+07')?.toISOString()).toBe(
      '2026-06-01T05:00:00.000Z'
    );
    expect(parseTimestamp('2026-06-01 12:00:00.123456+00')?.toISOString()).toBe(
      '2026-06-01T12:00:00.123Z'
    );
    expect(parseTimestamp('2026-06-01T12:00:00.5-0530')?.toISOString()).toBe(
      '2026-06-01T17:30:00.500Z'
    );
    expect(parseTimestamp('2026-06-01T12:00:00.12+07:00')?.toISOString()).toBe(
      '2026-06-01T05:00:00.120Z'
    );
    expect(parseTimestamp('2026-06-01t12:00z')?.toISOString()).toBe(
      '2026-06-01T12:00:00.000Z'
    );
    expect(parseTimestamp('2024-02-29')?.toISOString()).toBe(
      '2024-02-29T00:00:00.000Z'
    );
    expect(parseTimestamp('2026-06-01 12:00:00-0500')?.toISOString()).toBe(
      '2026-06-01T17:00:00.000Z'
    );

    // Rejects invalid dates, >6 fractional digits, malformed offsets, and garbage
    expect(parseTimestamp('2026-02-29T12:00:00Z')).toBeNull();
    expect(parseTimestamp('2026-06-01T12:00:00.1234567Z')).toBeNull();
    expect(parseTimestamp('2026-06-01T12:00:00.Z')).toBeNull();
    expect(parseTimestamp('2026-06-01T12:00:00+7')).toBeNull();
    expect(parseTimestamp('2026-06-01T25:00:00Z')).toBeNull();
    expect(parseTimestamp('2026-06-01T12:00:00+25:00')).toBeNull();
    expect(parseTimestamp('   ')).toBeNull();
    expect(parseTimestamp(null)).toBeNull();

    expect(parseTimestampStrict(null, 'test')).toBeNull();
    expect(
      parseTimestampStrict(
        '2026-06-01 12:00:00.123456+00',
        'test'
      )?.toISOString()
    ).toBe('2026-06-01T12:00:00.123Z');
    expect(() => parseTimestampStrict('not-a-date', 'test')).toThrow();
    expect(() => parseTimestampStrict(12345, 'test')).toThrow();
  });
});

describe('shared/url', () => {
  test('parses valid http/https URLs without global URL and refuses non-http or malformed inputs', () => {
    expect(
      parseHttpUrl('  https://cdn.example.com:8443/a/b.png?x=1#top ')
    ).toEqual({
      scheme: 'https',
      host: 'cdn.example.com',
      port: 8443,
      href: 'https://cdn.example.com:8443/a/b.png?x=1#top',
    });
    expect(parseHttpUrl('HTTP://localhost:3000/img.png')).toEqual({
      scheme: 'http',
      host: 'localhost',
      port: 3000,
      href: 'HTTP://localhost:3000/img.png',
    });
    expect(parseHttpUrl('https://[::1]:8080/avatar.png')).toEqual({
      scheme: 'https',
      host: '[::1]',
      port: 8080,
      href: 'https://[::1]:8080/avatar.png',
    });

    expect(resolveAbsoluteHttpUrl('javascript:alert(1)')).toBeNull();
    expect(
      resolveAbsoluteHttpUrl('javascript://example.com/%0aalert(1)')
    ).toBeNull();
    expect(resolveAbsoluteHttpUrl('data:image/png;base64,AAAA')).toBeNull();
    expect(resolveAbsoluteHttpUrl('file:///etc/passwd')).toBeNull();
    expect(resolveAbsoluteHttpUrl('ftp://cdn.example.com/a.png')).toBeNull();
    expect(resolveAbsoluteHttpUrl('/relative/path.png')).toBeNull();
    expect(resolveAbsoluteHttpUrl('//cdn.example.com/a.png')).toBeNull();
    expect(resolveAbsoluteHttpUrl('https://')).toBeNull();
    expect(resolveAbsoluteHttpUrl('https:///path')).toBeNull();
    expect(
      resolveAbsoluteHttpUrl('https://user:pass@example.com/a.png')
    ).toBeNull();
    expect(
      resolveAbsoluteHttpUrl('https://evil.com\\good.com/a.png')
    ).toBeNull();
    expect(
      resolveAbsoluteHttpUrl('https://example.com:99999/a.png')
    ).toBeNull();
    expect(resolveAbsoluteHttpUrl('https://example..com/a.png')).toBeNull();
  });
});

describe('shared/money', () => {
  test('formats zero-decimal, two-decimal, three-decimal, and huge BigInt amounts accurately', () => {
    expect(currencyFractionDigits('KRW')).toBe(0);
    expect(currencyFractionDigits('CLP')).toBe(0);
    expect(currencyFractionDigits('ISK')).toBe(0);
    expect(currencyFractionDigits('BIF')).toBe(0);
    expect(currencyFractionDigits('PYG')).toBe(0);
    expect(currencyFractionDigits('BHD')).toBe(3);

    expect(formatMoney('50000', 'KRW')).toBe('KRW 50,000');
    expect(formatMoney('65000000', 'VND')).toBe('65.000.000 \u20ab');
    expect(formatMoney('-500.25', 'USD', { signed: true })).toBe(
      `${UNICODE_MINUS}$500.25`
    );
    expect(formatMoney('0', 'USD', { signed: true })).toBe('$0.00');
    expect(formatMoney('12.345', 'USD')).toBe('$12.35');
    expect(formatMoney('1234.567', 'BHD')).toBe('BHD 1,234.567');
    expect(formatMoney('999999999999999999.99', 'USD')).toBe(
      '$999,999,999,999,999,999.99'
    );
    expect(formatMinorMoney(-12345n, 'USD', { signed: true })).toBe(
      `${UNICODE_MINUS}$123.45`
    );
    expect(formatMoney('bad', 'USD')).toBe(UNREADABLE_AMOUNT);
    expect(formatMoney('10', 'USD', { showAmounts: false })).toBe(
      MASKED_AMOUNT
    );
    expect(
      moneyAccessibilityLabel(MASKED_AMOUNT, {
        showAmounts: false,
        hiddenLabel: 'Hidden',
        unreadableLabel: 'Unreadable',
      })
    ).toBe('Hidden');
  });
});

describe('shared/firstDayOfWeek', () => {
  test('resolves canonical ISO weekday and converts cleanly to/from JS Sunday=0 index', () => {
    expect(resolveFirstDayOfWeek('auto', 'auto', 'en')).toBe(7);
    expect(resolveFirstDayOfWeek('auto', 'auto', 'vi')).toBe(1);
    expect(resolveFirstDayOfWeek('auto', 'auto', 'ar')).toBe(6);
    expect(resolveFirstDayOfWeekIndex('auto', 'auto', 'en')).toBe(0);
    expect(firstDayOfWeekToJsIndex(7)).toBe(0);
    expect(jsIndexToFirstDayOfWeek(0)).toBe(7);
    expect(normalizeFirstDayOfWeek(0)).toBe(7);
    expect(normalizeFirstDayOfWeek(7)).toBe(7);
  });
});

describe('shared/searchText', () => {
  test('matches SQL ILIKE without RegExp and finishes quickly on long hostile wildcard patterns', () => {
    const matcher = compileLocalIlike('a%b_c');
    expect(matcher instanceof RegExp).toBe(false);
    expect(matcher.test('xxA123B-Cyy')).toBe(true);
    expect(matcher.test('xxA123BCyy')).toBe(false);

    // Trailing backslash escapes the server's closing '%' wildcard.
    expect(localIlike('save 50%', '50\\')).toBe(true);
    expect(localIlike('save 50% today', '50\\')).toBe(false);
    expect(localIlike('save 50% today', '50\\%')).toBe(true);
    expect(localIlike('save 50 today', '50\\')).toBe(false);

    // Long pattern with repeated '%' wildcards completes in bounded time.
    const hostileMismatch = `${'a%'.repeat(40)}b`;
    const hostileMatch = `${'a%'.repeat(40)}a`;
    const longInput = 'a'.repeat(200);
    expect(localIlike(longInput, hostileMismatch)).toBe(false);
    expect(localIlike(longInput, hostileMatch)).toBe(true);

    expect(normalizeSearchText('  Ngôn ngữ  ')).toBe('ngon ngu');
    expect(matchesFoldedSearch('Ví tiền cá nhân', 'vi tien')).toBe(true);
    expect(matchesFoldedSearch('Ví tiền cá nhân', 'khac')).toBe(false);
  });
});
