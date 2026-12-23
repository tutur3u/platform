import { describe, expect, it } from 'vitest';
import {
  hideAddresses,
  hidePersonAddress,
  hideReportPrivateFields,
} from './report-private-fields';

describe('report private fields', () => {
  it.each([
    [
      'Rejected: <student@example.invalid> is not verified.',
      'Rejected: <[hidden]> is not verified.',
    ],
    ['to=a.b+c@example.invalid, d@example.invalid', '[hidden], [hidden]'],
    ["Unknown user o'brien@example.invalid.", 'Unknown user [hidden]'],
    ['Bounced: b+user=home.invalid@mail.invalid', 'Bounced: [hidden]'],
    ['Rejected: "jo doe"@example.invalid', 'Rejected: [hidden]'],
    ['Rejected: jo@[192.0.2.1] refused', 'Rejected: [hidden] refused'],
    ['GET /people?email=jo%40example.invalid', 'GET [hidden]'],
    ['Subject profile email is missing.', 'Subject profile email is missing.'],
  ])('hides the addresses in "%s"', (text, expected) => {
    expect(hideAddresses(text)).toBe(expected);
  });

  it('hides a name that is an address', () => {
    expect(
      hidePersonAddress({
        display_name: 'student@example.invalid',
        full_name: 'Synthetic Student',
      })
    ).toEqual({ display_name: null, full_name: 'Synthetic Student' });
    expect(hidePersonAddress(null)).toEqual({
      display_name: null,
      full_name: null,
    });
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
