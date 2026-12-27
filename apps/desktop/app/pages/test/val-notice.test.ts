import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { NOTICE_VERSION, VAL_LINKS } from '../../src/shared/val/notice';
import { en, vi } from '../src/ui/app/texts/val';

/** What people accepted under each version. Add a line, never change one. */
const ACCEPTED: Record<string, string> = {
  '2026-12-27.4':
    'b759b0c558996992a751c19b21987e05bc2bc83ff3305eb6dd90d301e97d7820',
  '2026-12-27.3':
    '9ac51f1f0d67108e4ab2f627843e4ce85bd96bb7bde3976ce186a6d9f52ebeed',
  '2026-12-27.2':
    '0696a40d73a2edc952609781bdd3d425bcb343993fc8dc927c6635e89beebdc3',
  '2026-12-27':
    'ae34bb9b1d399d5fbadfc2f668393562c7c68dc8bcd60eac6eb97e877e4479e1',
};

const notice = (texts: Record<string, string>) =>
  Object.entries(texts).filter(([key]) => key.startsWith('val.notice.'));

test('a changed notice has a new version, so everybody is asked again', () => {
  const text = JSON.stringify([notice(en), notice(vi), VAL_LINKS]);
  expect(createHash('sha256').update(text).digest('hex')).toBe(
    ACCEPTED[NOTICE_VERSION] ?? 'no line for this version'
  );
});

test('every link leads to RMIT over a safe connection', () => {
  for (const link of Object.values(VAL_LINKS)) {
    const { protocol, hostname } = new URL(link);
    expect(protocol).toBe('https:');
    expect(hostname).toMatch(/^(www|policies)\.rmit\.edu\.au$/);
  }
});
