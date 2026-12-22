import { describe, expect, it } from 'vitest';
import { isRecordChangedCode } from './record-changed-code';

describe('isRecordChangedCode', () => {
  it.each(['40001', 'PT409'])('accepts %s', (code) => {
    expect(isRecordChangedCode(code)).toBe(true);
  });

  it.each([
    '40P01',
    '55P03',
    '23505',
    'P0001',
    'PT429',
    '409',
    '',
    40001,
    null,
    undefined,
  ])('rejects %s', (code) => {
    expect(isRecordChangedCode(code)).toBe(false);
  });
});
