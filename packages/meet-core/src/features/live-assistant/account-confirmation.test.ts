import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import en from '../../../../../apps/meet/messages/en.json';
import vi from '../../../../../apps/meet/messages/vi.json';
import {
  isMiraAccountConfirmed,
  MIRA_ACCOUNT_CONFIRMATION_VERSION,
} from './account-confirmation';

it('binds the account confirmation version to the English and Vietnamese text', () => {
  const hash = (text: string) =>
    createHash('sha256').update(text).digest('hex');
  expect({
    version: MIRA_ACCOUNT_CONFIRMATION_VERSION,
    en: hash(en.meet.mira_consent.account_statement),
    vi: hash(vi.meet.mira_consent.account_statement),
  }).toEqual({
    version: '2026-11-25-v1',
    en: 'a72750bfa772b7582b13ed6e2232f1bcc128c1f375c3c9203750b72639b3f462',
    vi: 'c6181265a2135ddcb3f51ed400085f0d0c0e293530cd0aed40a6a0e94d8f3669',
  });
});

it('accepts the legacy version and a complete current marker', () => {
  const marker = {
    version: MIRA_ACCOUNT_CONFIRMATION_VERSION,
    confirmedAt: '2026-11-25T12:00:00.000Z',
    locale: 'vi',
    textHash: 'a'.repeat(64),
  };
  expect(isMiraAccountConfirmed(MIRA_ACCOUNT_CONFIRMATION_VERSION)).toBe(true);
  expect(isMiraAccountConfirmed(marker)).toBe(true);
  expect(isMiraAccountConfirmed({ ...marker, version: 'obsolete' })).toBe(
    false
  );
  expect(isMiraAccountConfirmed({ ...marker, confirmedAt: '' })).toBe(false);
});
