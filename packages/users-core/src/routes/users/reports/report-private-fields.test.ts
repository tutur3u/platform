import { describe, expect, it } from 'vitest';
import {
  hideAddresses,
  hideReportPrivateFields,
} from './report-private-fields';

describe('report private fields', () => {
  it.each([
    [
      'Rejected: <student@example.invalid> is not verified.',
      'Rejected: <[hidden]> is not verified.',
    ],
    ['to=a.b+c@example.invalid, d@example.invalid', 'to=[hidden], [hidden]'],
    ['Subject profile email is missing.', 'Subject profile email is missing.'],
  ])('hides the addresses in "%s"', (text, expected) => {
    expect(hideAddresses(text)).toBe(expected);
  });

  it('keeps a missing message missing', () => {
    expect(hideAddresses(null)).toBeNull();
    expect(hideAddresses(undefined)).toBeNull();
  });

  it.each([
    ['student@example.invalid', true],
    ['  ', false],
    [null, false],
  ])('says whether %j is an address on file', (user_email, expected) => {
    const report = hideReportPrivateFields({ id: 'report-a', user_email });
    expect(report).toMatchObject({
      has_user_email: expected,
      id: 'report-a',
      user_email: null,
    });
  });
});
