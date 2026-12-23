import { expect, test } from 'bun:test';
import type { CatalogModel } from '../src/model-catalog/types';
import type { FinderProgress } from '../src/review/types';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { clock, estimateCost, minutesLeft, sizeText } from '../src/ui/lib/find-run';

const at = (more: Partial<FinderProgress>): FinderProgress => ({ done: 0, total: 300, found: 0, request: 1, requests: 4, reading: 80, startedAt: 0, requestAt: 0, costUsd: 0, unpriced: 0, ...more });

test('time passed reads like a clock', () => {
  expect([-5, 0, 65_900, 3_725_000].map(clock)).toEqual(['0:00', '0:00', '1:05', '1:02:05']);
});

test('time left comes from the requests that are done, and is not guessed before the first', () => {
  expect(minutesLeft(at({}), 90_000)).toBeNull();
  // 100 records took two minutes, so 200 more take four, and one of those has passed.
  expect(minutesLeft(at({ done: 100, request: 2, requestAt: 120_000 }), 180_000)).toBe(3);
  expect(minutesLeft(at({ done: 100, request: 2, requestAt: 120_000 }), 900_000)).toBe(0);
});

test('an estimate needs a price', () => {
  const models = [{ id: 'google/sample', provider: 'google', model: 'sample', input: '0.000003', output: '0.00001' }] as unknown as CatalogModel[];
  expect(estimateCost(models, { provider: 'google', model: 'sample' }, 300_000, 2)).toBeCloseTo(0.36);
  expect(estimateCost(models, { provider: 'google', model: 'other' }, 300_000, 2)).toBeNull();
  expect(estimateCost(undefined, { provider: 'google', model: 'sample' }, 300_000, 2)).toBeNull();
});

test('one record is not counted as many', () => {
  const says = (texts: Record<keyof typeof en, string>, records: number) => texts[sizeText(records)].replace('{n}', String(records)).replace('{requests}', '1');
  expect([says(en, 1), says(en, 40)]).toEqual(['1 new or changed record. Requests: about 1.', '40 new or changed records. Requests: about 1.']);
  expect(says(vi, 1)).toBe('1 bản ghi mới hoặc đã thay đổi, trong khoảng 1 yêu cầu.');
});
