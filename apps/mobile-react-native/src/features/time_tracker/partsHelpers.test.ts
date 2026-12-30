import {
  categoryTokenToSorbetHue,
  computeFocusRingProgress,
  computeWholeSecondDuration,
  formatProofFileSize,
  formatWholeSecondsCompact,
  formatWholeSecondsDetailed,
  isoToZonedWallInput,
  parseZonedWallInputToUtcMs,
  verifyHttpsProofUrl,
} from './partsHelpers';
import { TIME_CATEGORY_COLOR_TOKENS } from './partsTypes';

describe('partsHelpers', () => {
  test('computes whole-second durations across midnight and refuses end <= start', () => {
    const startMs = parseZonedWallInputToUtcMs(
      '2026-12-25',
      '23:30',
      'Asia/Ho_Chi_Minh'
    );
    const endMs = parseZonedWallInputToUtcMs(
      '2026-12-26',
      '01:15',
      'Asia/Ho_Chi_Minh'
    );

    expect(startMs).not.toBeNull();
    expect(endMs).not.toBeNull();
    expect(computeWholeSecondDuration(startMs!, endMs!)).toBe(6300);

    // Sub-second remainder is floored to whole seconds.
    expect(computeWholeSecondDuration(1000, 3999)).toBe(2);

    // End equal to or before start is refused.
    expect(computeWholeSecondDuration(endMs!, startMs!)).toBeNull();
    expect(computeWholeSecondDuration(startMs!, startMs!)).toBeNull();
  });

  test('resolves DST spring-forward and fall-back transitions accurately using shared zonedTime', () => {
    // America/New_York springs forward on 2026-03-08 at 02:00 -> 03:00.
    const springStart = parseZonedWallInputToUtcMs(
      '2026-03-08',
      '01:30',
      'America/New_York'
    );
    const springEnd = parseZonedWallInputToUtcMs(
      '2026-03-08',
      '03:30',
      'America/New_York'
    );
    expect(computeWholeSecondDuration(springStart!, springEnd!)).toBe(3600);

    // Nonexistent wall time 02:30 advances by the one-hour gap, matching the shared resolver.
    const nonexistent = parseZonedWallInputToUtcMs(
      '2026-03-08',
      '02:30',
      'America/New_York'
    );
    expect(nonexistent).not.toBeNull();
    expect(
      isoToZonedWallInput(
        new Date(nonexistent!).toISOString(),
        'America/New_York'
      )
    ).toEqual({
      dateText: '2026-03-08',
      timeText: '03:30',
    });

    // America/New_York falls back on 2026-11-01 at 02:00 -> 01:00 (25-hour day).
    const fallStart = parseZonedWallInputToUtcMs(
      '2026-11-01',
      '00:30',
      'America/New_York'
    );
    const fallEnd = parseZonedWallInputToUtcMs(
      '2026-11-01',
      '02:30',
      'America/New_York'
    );
    expect(computeWholeSecondDuration(fallStart!, fallEnd!)).toBe(10800);
  });

  test('accepts only checked https proof URLs and rejects http, file, javascript, and credential URLs', () => {
    expect(verifyHttpsProofUrl('https://cdn.example.com/proof.png')).toBe(
      'https://cdn.example.com/proof.png'
    );
    expect(verifyHttpsProofUrl('http://cdn.example.com/proof.png')).toBeNull();
    expect(verifyHttpsProofUrl('file:///var/mobile/proof.png')).toBeNull();
    expect(verifyHttpsProofUrl('javascript:alert(1)')).toBeNull();
    expect(
      verifyHttpsProofUrl('https://user:pass@cdn.example.com/p.png')
    ).toBeNull();
    expect(verifyHttpsProofUrl('/relative/path.png')).toBeNull();
    expect(verifyHttpsProofUrl('')).toBeNull();
  });

  test('formats proof file sizes, whole-second durations, focus ring progress, and all 14 category colors', () => {
    expect(formatProofFileSize(512, 'Unknown')).toBe('512 B');
    expect(formatProofFileSize(2048, 'Unknown')).toBe('2.0 KB');
    expect(formatProofFileSize(2 * 1024 * 1024, 'Unknown')).toBe('2.0 MB');
    expect(formatProofFileSize(null, 'Size unknown')).toBe('Size unknown');

    expect(formatWholeSecondsCompact(45, 'en')).toBe('<1m');
    expect(formatWholeSecondsCompact(5400, 'en')).toBe('1h 30m');
    expect(formatWholeSecondsCompact(5400, 'vi')).toBe('1h 30p');
    expect(formatWholeSecondsDetailed(3665, 'en')).toBe('1h 1m 5s');

    expect(computeFocusRingProgress(750, 1500)).toBe(0.5);
    expect(computeFocusRingProgress(-10, 1500)).toBe(1);
    expect(computeFocusRingProgress(1800, 1500)).toBe(0);
    expect(computeFocusRingProgress(100, 0)).toBe(0);

    const validSorbetHues = new Set([
      'blue',
      'green',
      'orange',
      'red',
      'yellow',
      'purple',
      'pink',
      'teal',
      'gray',
    ]);
    for (const token of TIME_CATEGORY_COLOR_TOKENS) {
      expect(validSorbetHues.has(categoryTokenToSorbetHue(token))).toBe(true);
    }
  });
});
