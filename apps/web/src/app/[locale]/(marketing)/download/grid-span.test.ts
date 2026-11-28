import { describe, expect, it } from 'vitest';
import {
  DOWNLOAD_PLATFORMS,
  type DownloadPlatform,
  resolvePrimaryPlatform,
} from '@/lib/download-platform';
import { GRID_COLUMNS, gridSpanClass, lastCardSpan } from './grid-span';

// Cells the cards occupy per row; a flush grid has no partial final row.
function filledRows(count: number, columns: number) {
  const spans = Array.from({ length: count }, (_, index) =>
    index === count - 1 ? lastCardSpan(count, columns) : 1
  );
  return spans.reduce((total, span) => total + span, 0) % columns === 0;
}

describe('platform grid spans', () => {
  it('fills the final row for every card count', () => {
    for (let count = 1; count <= 8; count++) {
      expect(filledRows(count, GRID_COLUMNS.sm)).toBe(true);
      expect(filledRows(count, GRID_COLUMNS.lg)).toBe(true);
    }
  });

  it('spans only the last card', () => {
    expect(gridSpanClass(0, 5)).toBe('');
    expect(gridSpanClass(3, 5)).toBe('');
    expect(gridSpanClass(4, 5)).toBe('sm:col-span-2 lg:col-span-2');
    expect(gridSpanClass(3, 4)).toBe('lg:col-span-3');
    expect(gridSpanClass(2, 3)).toBe('sm:col-span-2 lg:col-span-1');
    expect(gridSpanClass(5, 6)).toBe('');
    expect(gridSpanClass(0, 0)).toBe('');
  });

  const detected: Array<DownloadPlatform | 'unknown'> = [
    'macos',
    'windows',
    'linux',
    'ios',
    'android',
    'unknown',
  ];
  it.each(detected)('leaves no empty cell when %s is recommended', (device) => {
    // Unknown devices fall back to the web card as the recommendation.
    const primary = resolvePrimaryPlatform(
      device === 'unknown' ? 'web' : device,
      DOWNLOAD_PLATFORMS
    );
    const grid = DOWNLOAD_PLATFORMS.filter((item) => item !== primary);
    expect(grid).toHaveLength(5);
    expect(gridSpanClass(grid.length - 1, grid.length)).toBe(
      'sm:col-span-2 lg:col-span-2'
    );
    for (const columns of [GRID_COLUMNS.sm, GRID_COLUMNS.lg])
      expect(filledRows(grid.length, columns)).toBe(true);
  });

  it('fills the grid when an unavailable desktop build falls back to web', () => {
    const primary = resolvePrimaryPlatform('linux', ['ios', 'web']);
    expect(primary).toBe('web');
    const grid = DOWNLOAD_PLATFORMS.filter((item) => item !== primary);
    expect(grid.at(-1)).toBe('linux');
    expect(gridSpanClass(grid.length - 1, grid.length)).toContain(
      'lg:col-span-2'
    );
  });
});
