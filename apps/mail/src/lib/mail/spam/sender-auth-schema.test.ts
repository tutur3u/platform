import { describe, expect, it } from 'vitest';
import { optionalSenderAuthField } from './sender-auth-schema';

const auth = { dkim: 'pass', dmarc: 'pass', fromAligned: true, spf: 'none' };

describe('optionalSenderAuthField', () => {
  it('accepts a complete result and an absent one', () => {
    expect(optionalSenderAuthField.parse(auth)).toEqual(auth);
    expect(optionalSenderAuthField.parse(undefined)).toBeUndefined();
  });

  it.each([
    ['null', null],
    ['an unknown verdict', { ...auth, dkim: 'maybe' }],
    ['a text alignment', { ...auth, fromAligned: 'true' }],
    ['an extra field', { ...auth, sender: 'x' }],
    ['a missing field', { fromAligned: true }],
  ])('drops %s instead of failing the event', (_label, value) => {
    expect(optionalSenderAuthField.parse(value)).toBeUndefined();
  });
});
