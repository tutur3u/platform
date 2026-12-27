import type { AppRows } from './rows.ts';

const PER_ROW = 3;

/** Home comes first and "Apps" last, so two places are not for a pinned app. */
export const pinsIn = (rows: AppRows): number =>
  rows === 'all' ? Number.POSITIVE_INFINITY : rows * PER_ROW - 2;
