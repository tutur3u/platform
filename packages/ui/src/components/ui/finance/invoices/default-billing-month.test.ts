import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultBillingMonth } from './default-billing-month';

const june1 = new Date(2026, 5, 1);

describe('suggested billing month of a running class', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [null, '2026-08'],
    [undefined, '2026-08'],
    ['auto', '2026-08'],
    ['Asia/Ho_Chi_Minh', '2026-08'],
    ['UTC', '2026-07'],
    ['America/New_York', '2026-07'],
  ])('at 00:30 on 1 August in Vietnam, zone %s', (timezone, month) => {
    vi.setSystemTime(new Date('2026-07-31T17:30:00Z'));

    expect(getDefaultBillingMonth(june1, null, timezone)).toBe(month);
  });

  it('changes at midnight in Vietnam when no zone is chosen', () => {
    vi.setSystemTime(new Date('2026-07-31T16:59:59Z'));
    expect(getDefaultBillingMonth(june1, null, null)).toBe('2026-07');

    vi.setSystemTime(new Date('2026-07-31T17:00:00Z'));
    expect(getDefaultBillingMonth(june1, null, null)).toBe('2026-08');
  });
});
