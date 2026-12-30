import {
  buildMeetInviteUrl,
  computeScheduleEndTimeIso,
  formatMeetLocalDateTime,
  parseMeetDurationValue,
  toMeetDurationValue,
} from './meetHelpers';

describe('meetHelpers', () => {
  it('builds HTTPS invite links strictly from meetOrigin and validated roomCode', () => {
    expect(
      buildMeetInviteUrl(
        'https://tuturuuu.com/meet',
        'abcdefghi-123456789-abcdefgh'
      )
    ).toBe(
      'https://tuturuuu.com/meet/r/abcdefghi-123456789-abcdefgh?openInBrowser=1'
    );

    expect(
      buildMeetInviteUrl(
        'https://meet.tuturuuu.com/',
        'abcdefghi-123456789-abcdefgh'
      )
    ).toBe(
      'https://meet.tuturuuu.com/r/abcdefghi-123456789-abcdefgh?openInBrowser=1'
    );

    // Rejects non-https, malformed origins, credentials, query/hash smuggling, and traversal.
    expect(
      buildMeetInviteUrl(
        'http://meet.tuturuuu.com',
        'abcdefghi-123456789-abcdefgh'
      )
    ).toBeNull();
    expect(
      buildMeetInviteUrl('javascript:alert(1)', 'abcdefghi-123456789-abcdefgh')
    ).toBeNull();
    expect(
      buildMeetInviteUrl(
        'https://user@meet.tuturuuu.com',
        'abcdefghi-123456789-abcdefgh'
      )
    ).toBeNull();
    expect(
      buildMeetInviteUrl(
        'https://meet.tuturuuu.com?next=evil',
        'abcdefghi-123456789-abcdefgh'
      )
    ).toBeNull();
    expect(
      buildMeetInviteUrl(
        'https://meet.tuturuuu.com#frag',
        'abcdefghi-123456789-abcdefgh'
      )
    ).toBeNull();
    expect(
      buildMeetInviteUrl(
        'https://tuturuuu.com/../evil',
        'abcdefghi-123456789-abcdefgh'
      )
    ).toBeNull();

    // Rejects invalid room codes (missing, too short, uppercase, URLs, slashes, query injection).
    expect(buildMeetInviteUrl('https://tuturuuu.com/meet', null)).toBeNull();
    expect(buildMeetInviteUrl('https://tuturuuu.com/meet', 'abc')).toBeNull();
    expect(
      buildMeetInviteUrl('https://tuturuuu.com/meet', 'ABCDEF-123456')
    ).toBeNull();
    expect(
      buildMeetInviteUrl(
        'https://tuturuuu.com/meet',
        'https://evil.example/r/abcdefghi'
      )
    ).toBeNull();
    expect(
      buildMeetInviteUrl('https://tuturuuu.com/meet', '../other-room')
    ).toBeNull();
    expect(
      buildMeetInviteUrl('https://tuturuuu.com/meet', 'abcdef123?evil=1')
    ).toBeNull();
  });

  it('formats local date/time without raw UTC ISO markers and computes schedule end time', () => {
    const enLabel = formatMeetLocalDateTime('2026-12-26T10:30:00Z', 'en');
    const viLabel = formatMeetLocalDateTime('2026-12-26T10:30:00Z', 'vi');
    expect(enLabel).not.toBeNull();
    expect(viLabel).not.toBeNull();
    expect(enLabel).not.toContain('T10:30:00Z');
    expect(viLabel).not.toContain('T10:30:00Z');
    expect(formatMeetLocalDateTime('not-a-date', 'en')).toBeNull();
    expect(formatMeetLocalDateTime(null, 'en')).toBeNull();

    expect(
      computeScheduleEndTimeIso(new Date('2026-12-26T10:00:00Z'), 90)
    ).toBe('2026-12-26T11:30:00.000Z');
  });

  it('converts duration options between numbers and strings for Select', () => {
    expect(toMeetDurationValue(30)).toBe('30');
    expect(toMeetDurationValue(120)).toBe('120');
    expect(parseMeetDurationValue('90')).toBe(90);
    expect(parseMeetDurationValue('invalid')).toBe(60);
  });
});
